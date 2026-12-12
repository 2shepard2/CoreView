// Whole-league scoreboards for the Ticker widget, from ESPN's public
// scoreboard feed (the same data Home Assistant's Team Tracker reads; no key,
// unofficial, so it may change). Only leagues a saved view lists are fetched.
//
// refresh(leagues, { force }) returns the snapshot screens get under
// data.scores, or null when nothing changed:
//   { ok, at, error, leagues: { "<id>": { ok, at, games: [game], stale?, error? } } }
//   game: { id, at (start ms), state: "pre"|"in"|"post", detail, tv,
//           home: { abbr, name, score, color, win }, away: { … } }
// A league with a game on is fetched every minute, others every 10 minutes
// (a failed one after 2). A failed fetch keeps the last games, marked stale.
const LEAGUES = {
  nfl: ["NFL", "football/nfl"], nba: ["NBA", "basketball/nba"], wnba: ["WNBA", "basketball/wnba"],
  mlb: ["MLB", "baseball/mlb"], nhl: ["NHL", "hockey/nhl"], mls: ["MLS", "soccer/usa.1"],
  ncaaf: ["College football", "football/college-football"], ncaamb: ["Men's college basketball", "basketball/mens-college-basketball"],
  ncaawb: ["Women's college basketball", "basketball/womens-college-basketball"]
};
const LEAGUE_OPTIONS = Object.entries(LEAGUES).map(([id, [name]]) => [id, name]);
const LIVE_MS = 60e3, IDLE_MS = 10 * 60e3, RETRY_MS = 2 * 60e3, TIMEOUT_MS = 10e3, MAX_GAMES = 60, MAX_BYTES = 3 * 1024 * 1024;
const BASE = "https://site.api.espn.com/apis/site/v2/sports";

const s = (v, n = 40) => (v === null || v === undefined ? "" : String(v).trim().slice(0, n));
const color = (c) => (/^[0-9a-f]{6}$/i.test(s(c)) ? "#" + s(c).toLowerCase() : null);

function side(c) {
  const t = (c && c.team) || {};
  const score = s(c && c.score, 4);
  return { abbr: s(t.abbreviation, 6), name: s(t.shortDisplayName || t.name || t.displayName, 30), score: score === "" ? null : score,
    color: color(t.color), win: c && c.winner === true };
}

// ESPN's scoreboard JSON -> our games (tolerant: anything odd is skipped).
function parseScoreboard(json) {
  const games = [];
  for (const e of (json && json.events) || []) {
    const c = e && e.competitions && e.competitions[0], st = e && e.status && e.status.type;
    if (!c || !st || !Array.isArray(c.competitors)) continue;
    const home = c.competitors.find((x) => x.homeAway === "home"), away = c.competitors.find((x) => x.homeAway === "away");
    const at = Date.parse(e.date);
    if (!home || !away || !Number.isFinite(at) || !["pre", "in", "post"].includes(st.state)) continue;
    const tv = [];
    for (const b of c.broadcasts || []) for (const n of b.names || []) if (tv.length < 2 && !tv.includes(n)) tv.push(s(n, 30));
    games.push({ id: s(e.id, 20), at, state: st.state, detail: st.state === "pre" ? "" : s(st.shortDetail, 40), tv: tv.join(", "), home: side(home), away: side(away) });
    if (games.length >= MAX_GAMES) break;
  }
  return games;
}

function createScores({ fetchImpl = fetch, now = Date.now, log = () => {}, base = BASE } = {}) {
  let leagues = {};
  const checked = {};
  let lastSet = "";

  async function fetchLeague(id) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const rsp = await fetchImpl(`${base}/${LEAGUES[id][1]}/scoreboard`, { signal: ctl.signal, headers: { Accept: "application/json", "User-Agent": "CoreView-Studio" } });
      if (!rsp.ok) throw new Error(`ESPN said ${rsp.status}`);
      const text = await rsp.text();
      if (text.length > MAX_BYTES) throw new Error("That scoreboard is too big");
      return parseScoreboard(JSON.parse(text));
    } catch (e) {
      if (e.name === "AbortError") throw new Error("Took too long to answer");
      if (e instanceof SyntaxError) throw new Error("ESPN sent something that isn't a scoreboard");
      if (e.cause || e.name === "TypeError") throw new Error("Couldn't connect");
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function refresh(ids, { force = false } = {}) {
    const list = [...new Set((ids || []).filter((x) => Object.hasOwn(LEAGUES, x)))].sort(), set = list.join("|");
    let changed = set !== lastSet;
    lastSet = set;
    const t = now(), next = {};
    await Promise.all(list.map(async (id) => {
      const prev = leagues[id], age = t - (checked[id] || 0);
      const pace = !prev ? 0 : !prev.ok ? RETRY_MS : prev.games.some((g) => g.state === "in" || (g.state === "pre" && g.at - t < 15 * 60e3 && g.at > t - 3 * 3600e3)) ? LIVE_MS : IDLE_MS;
      if (prev && !force && age < pace) { next[id] = prev; return; }
      checked[id] = t;
      try {
        next[id] = { ok: true, at: t, games: await fetchLeague(id) };
      } catch (e) {
        log(`scores: ${id}: ${e.message}`);
        next[id] = { ok: false, stale: true, error: e.message, at: prev ? prev.at : null, games: prev ? prev.games : [] };
      }
      const a = prev || {};
      if (a.ok !== next[id].ok || a.at !== next[id].at || JSON.stringify(a.games) !== JSON.stringify(next[id].games)) changed = true;
    }));
    for (const id of Object.keys(checked)) if (!list.includes(id)) delete checked[id];
    leagues = next;
    if (!changed) return null;
    const bad = list.map((id) => leagues[id]).filter((l) => l && !l.ok);
    return { ok: list.length > 0 && bad.length === 0, at: t, error: bad.length ? bad[0].error : null, leagues };
  }
  return { refresh, snapshot: () => leagues };
}

module.exports = { createScores, parseScoreboard, LEAGUES, LEAGUE_OPTIONS };
