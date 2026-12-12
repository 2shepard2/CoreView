// News feeds for the Headlines widget: RSS 2.0, RSS 1.0 and Atom over http(s).
// No dependencies. The server only asks for addresses a view lists
// (viewNeeds().news), never for what a screen sends.
//
// refresh(urls, { force }) returns the snapshot screens get under data.news,
// or null when nothing changed:
//   { ok, at, error, feeds: { "<url>": { ok, at, title, items: [{ title, link, at, video?, short? }], stale?, error? } } }
// (video/short: YouTube channel feeds, for the Video clips widget)
// A failed fetch keeps that feed's last good items but marks it
// ok: false, stale: true, error (same contract as the lab feed). Each feed is
// fetched at most every 15 minutes (a failed one is retried after 2).
const TTL_MS = 15 * 60e3, RETRY_MS = 2 * 60e3, TIMEOUT_MS = 10e3, MAX_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 30, MAX_FEEDS = 40, MAX_TITLE = 200;

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
function decodeEntities(s) {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (m, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : m;
    const n = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
}
// CDATA is literal text; anything else has entities decoded. Tags are then removed.
function plain(raw) {
  let out = "", last = 0, m;
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  while ((m = cdata.exec(raw))) { out += decodeEntities(raw.slice(last, m.index)) + m[1]; last = m.index + m[0].length; }
  out += decodeEntities(raw.slice(last));
  return out.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
const tagBody = (block, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, "i").exec(block);
  return m ? m[1] : null;
};
const httpUrl = (s) => { try { const u = new URL(String(s).trim()); return u.protocol === "http:" || u.protocol === "https:" ? u.href : ""; } catch (_e) { return ""; } };
function linkOf(block) {
  const atom = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => m[1]);
  for (const attrs of atom) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (href && (!rel || (rel[1] || rel[2]) === "alternate")) { const u = httpUrl(decodeEntities(href[1] || href[2] || "")); if (u) return u; }
  }
  const body = tagBody(block, "link");
  return body ? httpUrl(plain(body)) : "";
}
function dateOf(block) {
  for (const name of ["pubDate", "published", "updated", "dc:date", "date"]) {
    const body = tagBody(block, name);
    const t = body ? Date.parse(plain(body)) : NaN;
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// Tolerant: anything that isn't a feed gives { title: "", items: [] }.
function parseFeed(xml) {
  const text = String(xml || "");
  const items = [];
  const re = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  while ((m = re.exec(text)) && items.length < MAX_ITEMS) {
    const t = tagBody(m[2], "title");
    const title = t ? plain(t).slice(0, MAX_TITLE) : "";
    if (!title) continue;
    const item = { title, link: linkOf(m[2]), at: dateOf(m[2]) };
    // YouTube channel feeds: the video, and whether it is a Short (tall, skipped by Video clips).
    const vid = /<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/.exec(m[2]);
    if (vid) { item.video = vid[1]; if (/\/shorts\//.test(item.link)) item.short = true; }
    items.push(item);
  }
  const head = text.replace(re, "");
  const ct = tagBody(head, "title");
  return { title: ct ? plain(ct).slice(0, 80) : "", items };
}
const looksLikeFeed = (xml) => /<(rss|feed|rdf:RDF)\b/i.test(xml);

async function readCapped(rsp) {
  const len = Number(rsp.headers.get("content-length"));
  if (len > MAX_BYTES) throw new Error("That feed is too big");
  const chunks = [];
  let size = 0;
  for await (const c of rsp.body) {
    size += c.length;
    if (size > MAX_BYTES) throw new Error("That feed is too big");
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function createNews({ fetchImpl = fetch, now = Date.now, log = () => {}, ttl = TTL_MS } = {}) {
  let feeds = {};                 // url -> entry (see top of file)
  const checked = {};             // url -> ms of the last attempt
  let lastSet = "";

  async function fetchFeed(url) {
    if (!httpUrl(url)) throw new Error("Only http and https addresses work");
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const rsp = await fetchImpl(url, { signal: ctl.signal, redirect: "follow", headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.5", "User-Agent": "CoreView-Studio" } });
      if (!rsp.ok) throw new Error(`The site said ${rsp.status}`);
      const xml = await readCapped(rsp);
      if (!looksLikeFeed(xml)) throw new Error("That address isn't a news feed");
      return parseFeed(xml);
    } catch (e) {
      if (e.name === "AbortError") throw new Error("Took too long to answer");
      if (e.cause || e.name === "TypeError") throw new Error("Couldn't connect");
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function refresh(urls, { force = false } = {}) {
    const list = [...new Set((urls || []).map(String))].sort().slice(0, MAX_FEEDS), set = list.join("|");
    let changed = set !== lastSet;
    lastSet = set;
    const t = now(), next = {};
    await Promise.all(list.map(async (url) => {
      const prev = feeds[url], age = t - (checked[url] || 0);
      if (prev && !force && age < (prev.ok ? ttl : RETRY_MS)) { next[url] = prev; return; }
      checked[url] = t;
      try {
        const f = await fetchFeed(url);
        next[url] = { ok: true, at: t, title: f.title, items: f.items };
      } catch (e) {
        log(`news: ${url.replace(/[?#].*$/, "")}: ${e.message}`);
        next[url] = { ok: false, stale: true, error: e.message, at: prev ? prev.at : null, title: prev ? prev.title : "", items: prev ? prev.items : [] };
      }
      const a = prev || {};
      if (a.ok !== next[url].ok || a.error !== next[url].error || a.at !== next[url].at) changed = true;
    }));
    for (const u of Object.keys(checked)) if (!list.includes(u)) delete checked[u];
    feeds = next;
    if (!changed) return null;
    const bad = list.map((u) => feeds[u]).filter((f) => f && !f.ok);
    return { ok: list.length > 0 && bad.length === 0, at: t, error: bad.length ? bad[0].error : null, feeds };
  }
  return { refresh, snapshot: () => feeds };
}

module.exports = { createNews, parseFeed, decodeEntities, httpUrl, MAX_ITEMS };
