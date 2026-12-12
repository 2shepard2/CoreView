// What YouTube channels are streaming live right now, for the Live TV widget.
// No API key: a channel's /live page names the live video (canonical
// watch?v=…) and says "isLive":true while it is on air. The server only asks
// about channels a saved view lists (viewNeeds().live).
//
// refresh(ids, { force }) returns the snapshot screens get under data.live, or
// null when nothing changed:
//   { ok, at, error, channels: { "<id>": { ok, at, video, title, stale?, error? } } }
// video is null when the channel isn't live. A failed check keeps the last
// answer but marks it ok: false, stale: true (same contract as news and lab).
// Each channel is checked at most every 5 minutes (a failed one after 2).
const TTL_MS = 5 * 60e3, RETRY_MS = 2 * 60e3, TIMEOUT_MS = 12e3, MAX_BYTES = 4 * 1024 * 1024, MAX_CHANNELS = 40;
const CHANNEL = /^UC[0-9A-Za-z_-]{22}$/;

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
const unescape = (s) => s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (m, n) => NAMED[n]);

// The live video on a channel's /live page, or null if it isn't live.
function parseLivePage(html) {
  const text = String(html || "");
  const v = /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/.exec(text);
  if (!v || !/"isLive":true/.test(text)) return null;
  const t = /<meta name="title" content="([^"]{0,300})"/.exec(text);
  return { video: v[1], title: t ? unescape(t[1]).replace(/\s+/g, " ").trim().slice(0, 160) : "" };
}

async function readCapped(rsp) {
  const chunks = [];
  let size = 0;
  for await (const c of rsp.body) {
    size += c.length;
    if (size > MAX_BYTES) break; // the markers are near the top
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function createLive({ fetchImpl = fetch, now = Date.now, log = () => {}, ttl = TTL_MS, base = "https://www.youtube.com" } = {}) {
  let channels = {};
  const checked = {};
  let lastSet = "";

  async function check(id) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const rsp = await fetchImpl(`${base}/channel/${id}/live`, { signal: ctl.signal, redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (CoreView-Studio)", "Accept-Language": "en-US,en;q=0.8", Cookie: "CONSENT=YES+1" } });
      if (!rsp.ok) throw new Error(`YouTube said ${rsp.status}`);
      return parseLivePage(await readCapped(rsp));
    } catch (e) {
      if (e.name === "AbortError") throw new Error("Took too long to answer");
      if (e.cause || e.name === "TypeError") throw new Error("Couldn't connect");
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function refresh(ids, { force = false } = {}) {
    const list = [...new Set((ids || []).filter((x) => CHANNEL.test(x)))].sort().slice(0, MAX_CHANNELS), set = list.join("|");
    let changed = set !== lastSet;
    lastSet = set;
    const t = now(), next = {};
    await Promise.all(list.map(async (id) => {
      const prev = channels[id], age = t - (checked[id] || 0);
      if (prev && !force && age < (prev.ok ? ttl : RETRY_MS)) { next[id] = prev; return; }
      checked[id] = t;
      try {
        const live = await check(id);
        next[id] = { ok: true, at: t, video: live ? live.video : null, title: live ? live.title : "" };
      } catch (e) {
        log(`live: ${id}: ${e.message}`);
        next[id] = { ok: false, stale: true, error: e.message, at: prev ? prev.at : null, video: prev ? prev.video : null, title: prev ? prev.title : "" };
      }
      const a = prev || {};
      if (a.ok !== next[id].ok || a.at !== next[id].at || a.video !== next[id].video || a.title !== next[id].title || a.error !== next[id].error) changed = true;
    }));
    for (const id of Object.keys(checked)) if (!list.includes(id)) delete checked[id];
    channels = next;
    if (!changed) return null;
    const bad = list.map((id) => channels[id]).filter((c) => c && !c.ok);
    return { ok: list.length > 0 && bad.length === 0, at: t, error: bad.length ? bad[0].error : null, channels };
  }
  return { refresh, snapshot: () => channels };
}

module.exports = { createLive, parseLivePage };
