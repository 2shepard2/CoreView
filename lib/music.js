// Music for the "Music player" widget: play the household's own library on
// the screen itself, and ask for new songs that then download on their own.
//
//   Library   Navidrome (or any Subsonic server) with one user account.
//             Screens never hold its password: covers and audio come
//             through Studio (cover(), stream()).
//   Requests  Soulbeet (optional), which logs in with the same Navidrome
//             account, finds a copy and imports it into the library. Every
//             request is written to data/music-requests.json (Studio shows
//             it in Settings).
//
// Finding songs to ask for: Apple's public song catalogue by default (no key;
// ranked by popularity, so "africa" finds Toto and Weezer first; only the
// search words leave the house), or Soulbeet's own MusicBrainz search
// (MUSIC_SEARCH=soulbeet). Either way Soulbeet does the download.
//
// Request states: searching -> waiting (in the sharer's queue) -> downloading
// -> adding (imported, waiting for the library to list it) -> ready, or
// failed (with a reason a kid can read).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");

const ID = /^[\w.-]{1,80}$/;
const KEEP = 300;                       // request log entries kept
const READY_CHECK_MS = 45 * 1000;       // look for pending requests in the library
const GIVE_UP_MS = 6 * 3600 * 1000;     // a request that never lands

const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
const clip = (s, n) => String(s || "").slice(0, n);

// "Get Low (Radio Edit)" -> "Get Low": what a downloader should look for.
function plainTitle(t) {
  return String(t || "")
    .replace(/\s*[([](feat\.?|ft\.?|featuring|with|radio edit|clean|explicit|single version|album version|remaster(ed)?|mono|stereo)\b[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(radio edit|single version|remaster(ed)?( \d{4})?|\d{4} remaster(ed)?)\b.*$/i, "")
    .trim() || String(t || "");
}
const ART = /^https:\/\/is\d+-ssl\.mzstatic\.com\/image\/thumb\/[\w./%-]+\/\d+x\d+bb\.(jpg|png)$/;

function createMusic({ navidromeUrl, soulbeetUrl = "", username, readPassword, dataDir, fetchImpl = fetch,
  WebSocketImpl = globalThis.WebSocket, log = () => {}, now = Date.now, songSearch = "itunes", country = "US" }) {
  const nd = String(navidromeUrl || "").replace(/\/+$/, "");
  const sb = String(soulbeetUrl || "").replace(/\/+$/, "");
  const user = String(username || "");
  const pass = () => (readPassword ? readPassword() : "");
  const configured = () => Boolean(nd && user && pass());
  const canRequest = () => Boolean(configured() && sb);
  const covers = new Map();
  let failing = false;

  // ---------- Navidrome (Subsonic API) ----------
  function subsonicUrl(method, params = {}) {
    const salt = crypto.randomBytes(6).toString("hex");
    const token = crypto.createHash("md5").update(pass() + salt).digest("hex");
    const q = new URLSearchParams({ u: user, t: token, s: salt, v: "1.16.1", c: "coreview", f: "json" });
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) q.set(k, String(v));
    return `${nd}/rest/${method}?${q}`;
  }
  async function subsonic(method, params) {
    if (!configured()) throw Object.assign(new Error("Music isn't connected yet"), { status: 503 });
    let rsp;
    try {
      rsp = await fetchImpl(subsonicUrl(method, params), { redirect: "error", signal: AbortSignal.timeout(10000) });
    } catch (err) {
      if (!failing) log(`music: can't reach the library (${err.message})`);
      failing = true;
      throw Object.assign(new Error("Can't reach the music library"), { status: 502 });
    }
    const body = rsp.ok ? await rsp.json().catch(() => null) : null;
    const r = body && body["subsonic-response"];
    if (!r || r.status !== "ok") {
      const why = r && r.error ? r.error.message : `HTTP ${rsp.status}`;
      if (!failing) log(`music: library said ${why}`);
      failing = true;
      throw Object.assign(new Error(r && r.error && r.error.code === 40 ? "The music library refused the login" : "The music library didn't answer"), { status: 502 });
    }
    if (failing) log("music: library reachable again");
    failing = false;
    return r;
  }
  const song = (x) => ({
    id: x.id, title: clip(x.title, 120), artist: clip(x.artist || x.displayArtist, 120), album: clip(x.album, 120),
    secs: x.duration || null, cover: x.coverArt || null
  });
  const album = (x) => ({ id: x.id, name: clip(x.name || x.title, 120), artist: clip(x.artist, 120), cover: x.coverArt || null, count: x.songCount || null });

  async function ping() { await subsonic("ping"); return true; }
  async function home() {
    const [pl, newest, req] = await Promise.all([
      subsonic("getPlaylists"), subsonic("getAlbumList2", { type: "newest", size: 12 }), Promise.resolve(recentRequests())]);
    return {
      playlists: ((pl.playlists && pl.playlists.playlist) || []).slice(0, 12).map((p) => ({ id: p.id, name: clip(p.name, 80), count: p.songCount || 0, cover: p.coverArt || null })),
      newest: ((newest.albumList2 && newest.albumList2.album) || []).map(album),
      requests: req, canRequest: canRequest()
    };
  }
  async function search(q) {
    q = String(q || "").trim().slice(0, 80);
    if (!q) return { songs: [], albums: [] };
    const r = (await subsonic("search3", { query: q, songCount: 30, albumCount: 8, artistCount: 0 })).searchResult3 || {};
    return { songs: (r.song || []).map(song), albums: (r.album || []).map(album) };
  }
  async function albumSongs(id) {
    if (!ID.test(id)) throw Object.assign(new Error("Bad id"), { status: 400 });
    const a = (await subsonic("getAlbum", { id })).album || {};
    return { name: clip(a.name, 120), artist: clip(a.artist, 120), songs: (a.song || []).map(song) };
  }
  async function playlistSongs(id) {
    if (!ID.test(id)) throw Object.assign(new Error("Bad id"), { status: 400 });
    const p = (await subsonic("getPlaylist", { id })).playlist || {};
    return { name: clip(p.name, 120), songs: (p.entry || []).map(song) };
  }

  // Cover art as a small JPEG/PNG, kept in memory for a day.
  async function cover(id) {
    if (!ID.test(id) || !configured()) return null;
    const hit = covers.get(id);
    if (hit && now() - hit.at < 864e5) return hit;
    const rsp = await fetchImpl(subsonicUrl("getCoverArt", { id, size: 300 }), { redirect: "error", signal: AbortSignal.timeout(15000) }).catch(() => null);
    const type = rsp && rsp.headers.get("content-type");
    if (!rsp || !rsp.ok || !/^image\//.test(type || "")) return null;
    const img = { body: Buffer.from(await rsp.arrayBuffer()), type, at: now() };
    covers.set(id, img);
    while (covers.size > 200) covers.delete(covers.keys().next().value);
    return img;
  }

  // Audio for the screen's <audio>: MP3 at 192k (screens and small speakers
  // don't need lossless). Range requests pass through so seeking works.
  async function stream(id, req, res) {
    if (!ID.test(id) || !configured()) { res.writeHead(404); return res.end(); }
    const ctl = new AbortController();
    res.on("close", () => ctl.abort());
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    let rsp;
    try {
      rsp = await fetchImpl(subsonicUrl("stream", { id, format: "mp3", maxBitRate: 192, estimateContentLength: true }), { headers, redirect: "error", signal: ctl.signal });
    } catch (_e) { rsp = null; }
    if (!rsp || !rsp.ok || !rsp.body || /json|xml/.test(rsp.headers.get("content-type") || "")) {
      if (!res.headersSent) { res.writeHead(502, { "Content-Type": "text/plain" }); res.end("Can't play that song"); }
      return;
    }
    const out = { "Content-Type": rsp.headers.get("content-type") || "audio/mpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" };
    for (const h of ["content-length", "content-range", "accept-ranges"]) if (rsp.headers.get(h)) out[h.replace(/(^|-)\w/g, (c) => c.toUpperCase())] = rsp.headers.get(h);
    res.writeHead(rsp.status, out);
    Readable.fromWeb(rsp.body).on("error", () => res.destroy()).pipe(res);
  }

  // ---------- request log ----------
  const file = dataDir ? path.join(dataDir, "music-requests.json") : null;
  let requests = [];
  try { requests = file ? JSON.parse(fs.readFileSync(file, "utf8")).requests || [] : []; } catch (_e) { requests = []; }
  function save() {
    if (!file) return;
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, requests: requests.slice(-KEEP) }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const PENDING = ["searching", "waiting", "downloading", "adding"];
  const pending = () => requests.filter((r) => PENDING.includes(r.status));
  const publicReq = (r) => ({ id: r.id, at: r.at, title: r.title, artist: r.artist, status: r.status, note: r.note || "", songId: r.songId || null,
    cover: r.cover || null, art: r.art || null, percent: r.status === "downloading" && r.percent ? Math.round(r.percent) : null });
  function recentRequests(n = 8) { return requests.slice(-n).reverse().map(publicReq); }
  function setStatus(r, status, note, extra = {}) {
    if (r.status === status && (r.note || "") === (note || "")) return;
    Object.assign(r, { status, note: note || "", updated: now() }, extra);
    log(`music: request "${r.artist} - ${r.title}" (${r.screen || "?"}) -> ${status}${note ? ` (${note})` : ""}`);
    save();
  }

  // ---------- Soulbeet ----------
  let cookie = "";
  async function soulbeet(method, p, bodyObj, retry = true) {
    if (!canRequest()) throw Object.assign(new Error("Song requests aren't set up"), { status: 503 });
    if (!cookie) await login();
    const rsp = await fetchImpl(sb + p, {
      method, headers: { "Content-Type": "application/json", Accept: "application/json", Cookie: cookie },
      body: bodyObj === undefined ? undefined : JSON.stringify(bodyObj), redirect: "error", signal: AbortSignal.timeout(20000)
    }).catch((err) => { throw Object.assign(new Error(`Can't reach the song finder (${err.message})`), { status: 502 }); });
    if (rsp.status === 401 && retry) { cookie = ""; return soulbeet(method, p, bodyObj, false); }
    const data = await rsp.json().catch(() => null);
    if (!rsp.ok) throw Object.assign(new Error((data && data.error) || `The song finder said ${rsp.status}`), { status: 502 });
    return data;
  }
  async function login() {
    const rsp = await fetchImpl(`${sb}/api/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pass() }),
      redirect: "error", signal: AbortSignal.timeout(15000)
    }).catch((err) => { throw Object.assign(new Error(`Can't reach the song finder (${err.message})`), { status: 502 }); });
    const set = rsp.headers.get("set-cookie") || "";
    if (!rsp.ok || !/^auth_token=/.test(set)) throw Object.assign(new Error("The song finder refused the login"), { status: 502 });
    cookie = set.split(";")[0];
    return true;
  }

  // Songs we could get, newest catalogue match first. Each comes back as the
  // finder's own track object (needed to ask for it), plus display fields.
  async function find(q) {
    q = String(q || "").trim().slice(0, 80);
    if (!q) return { tracks: [] };
    if (songSearch !== "soulbeet") {
      try { return await findApple(q); } catch (err) { log(`music: Apple song search failed (${err.message}); using Soulbeet's`); }
    }
    const d = await soulbeet("POST", "/api/metadata/search/track", { input: { query: q, artist: null } });
    const seen = new Set(), tracks = [];
    for (const t of (d && d.results) || []) {
      if (t.kind !== "Track" || !t.title || !t.artist) continue;
      const k = norm(t.artist) + "|" + norm(t.title);
      if (seen.has(k)) continue;
      seen.add(k);
      tracks.push({ key: key(t), title: clip(t.title, 120), artist: clip(t.artist, 120),
        album: clip(t.album_title, 120), year: t.release_date ? String(t.release_date).slice(0, 4) : "" });
      if (tracks.length >= 15) break;
    }
    return { tracks };
  }

  const key = (t) => Buffer.from(JSON.stringify(t)).toString("base64url");
  const mmss = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  async function findApple(q) {
    const u = `https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: "song", limit: "30", country: /^[A-Z]{2}$/.test(country) ? country : "US" })}`;
    const rsp = await fetchImpl(u, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!rsp.ok) throw new Error(`HTTP ${rsp.status}`);
    const seen = new Set(), tracks = [];
    for (const x of ((await rsp.json()) || {}).results || []) {
      if (x.kind !== "song" || !x.trackName || !x.artistName) continue;
      const title = plainTitle(x.trackName), k = norm(x.artistName) + "|" + norm(title);
      if (seen.has(k)) continue;
      seen.add(k);
      // What Soulbeet needs to look for it (its own Track shape).
      const t = { id: `itunes:${x.trackId}`, title, artist: x.artistName, album_id: null, album_title: x.collectionName || null,
        release_date: x.releaseDate ? String(x.releaseDate).slice(0, 10) : null, duration: x.trackTimeMillis ? mmss(x.trackTimeMillis) : null };
      const art = ART.test(x.artworkUrl100 || "") ? x.artworkUrl100 : null;
      tracks.push({ key: key({ ...t, art }), title: clip(x.trackName, 120), artist: clip(x.artistName, 120), album: clip(x.collectionName, 120),
        year: t.release_date ? t.release_date.slice(0, 4) : "", art });
      if (tracks.length >= 15) break;
    }
    return { tracks };
  }
  // Album art for Apple results, only from Apple's image host; kept a day.
  const arts = new Map();
  async function art(url) {
    if (!ART.test(url || "")) return null;
    const hit = arts.get(url);
    if (hit && now() - hit.at < 864e5) return hit;
    const rsp = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(10000) }).catch(() => null);
    const type = rsp && rsp.headers.get("content-type");
    if (!rsp || !rsp.ok || !/^image\//.test(type || "")) return null;
    const img = { body: Buffer.from(await rsp.arrayBuffer()), type, at: now() };
    arts.set(url, img);
    while (arts.size > 200) arts.delete(arts.keys().next().value);
    return img;
  }

  let folder = null;
  async function request(key, { screen } = {}) {
    let track;
    try { track = JSON.parse(Buffer.from(String(key || ""), "base64url").toString("utf8")); } catch (_e) { track = null; }
    if (!track || typeof track.title !== "string" || typeof track.artist !== "string" || typeof track.id !== "string" || String(key).length > 4000) {
      throw Object.assign(new Error("Pick a song from the list"), { status: 400 });
    }
    const dup = pending().find((r) => norm(r.artist) === norm(track.artist) && norm(r.title) === norm(track.title));
    if (dup) return publicReq(dup);
    // Already in the library? Then there's nothing to get.
    const have = await inLibrary(track.title, track.artist).catch(() => null);
    const artUrl = ART.test(track.art || "") ? track.art : null;
    delete track.art;
    const r = { id: crypto.randomBytes(6).toString("hex"), at: now(), screen: clip(screen, 60), title: clip(track.title, 120), artist: clip(track.artist, 120),
      album: clip(track.album_title, 120), art: artUrl, status: "searching", note: "" };
    requests.push(r);
    if (have) { setStatus(r, "ready", "Already in your music", { songId: have.id, cover: have.cover }); return publicReq(r); }
    log(`music: request "${r.artist} - ${r.title}" from ${r.screen || "a screen"}`);
    save();
    try {
      if (!folder) {
        const fs2 = await soulbeet("GET", "/api/folders");
        folder = Array.isArray(fs2) && fs2[0];
        if (!folder) throw Object.assign(new Error("The song finder has no music folder for this account"), { status: 502 });
      }
      watch();
      const res = await soulbeet("POST", "/api/auto-download", { req: { query: { album: null, tracks: [track] }, folder_id: folder.id, folder_path: folder.path } });
      if (res && res.Accepted) { r.batch = res.Accepted.batch_id; save(); }
      else setStatus(r, "failed", "Couldn't start looking for it", { why: clip(res && res.Error, 200) });
    } catch (err) {
      setStatus(r, "failed", "Couldn't start looking for it", { why: clip(err.message, 200) });
    }
    return publicReq(r);
  }

  async function inLibrary(title, artist) {
    const r = (await subsonic("search3", { query: title, songCount: 20, albumCount: 0, artistCount: 0 })).searchResult3 || {};
    const t = norm(title), a = norm(artist);
    const hit = (r.song || []).find((x) => {
      const xt = norm(x.title), xa = norm(x.artist);
      return (xt === t || xt.startsWith(t)) && (xa.includes(a) || a.includes(xa));
    });
    return hit ? song(hit) : null;
  }

  // Progress from the finder, live over its WebSocket while anything is pending.
  let ws = null;
  function watch() {
    if (ws || !WebSocketImpl || !cookie) return;
    try {
      ws = new WebSocketImpl(sb.replace(/^http/, "ws") + "/api/downloads/updates", { headers: { Cookie: cookie } });
    } catch (_e) { ws = null; return; }
    ws.binaryType = "arraybuffer";
    // Soulbeet sends its JSON in binary frames.
    ws.onmessage = (m) => { try { onEvent(JSON.parse(typeof m.data === "string" ? m.data : Buffer.from(m.data).toString("utf8"))); } catch (_e) { /* not for us */ } };
    ws.onclose = () => { ws = null; if (pending().length) setTimeout(watch, 30000).unref?.(); };
    ws.onerror = () => {};
  }
  function onEvent(ev) {
    if (ev && Array.isArray(ev.Progress)) { for (const p of ev.Progress) onProgress(p); return; }
    const a = ev && ev.AutoDownload;
    if (!a) return;
    const [kind, d] = Object.entries(a)[0] || [];
    const r = d && requests.find((x) => x.batch === d.batch_id);
    if (!r || r.status === "ready" || r.status === "failed") return;
    if ((kind === "PickedSource" || kind === "Downloading") && r.status === "searching") setStatus(r, "waiting", "");
    else if (kind === "FallbackToManual") setStatus(r, "failed", "Couldn't find a good copy", { why: `best match ${Math.round((d.best_score || 0) * 100)}%` });
    else if (kind === "Failed") setStatus(r, "failed", "Couldn't get it", { why: clip(d.error, 200) });
  }

  // One file's progress from Soulbeet's monitor (state "Queued", "InProgress",
  // "Completed", "Importing", "Imported", "ImportSkipped", "Cancelled" or
  // {"Failed": "why"}).
  function onProgress(p) {
    const r = p && p.batch_id && requests.find((x) => x.batch === p.batch_id);
    if (!r || !PENDING.includes(r.status)) return;
    const st = p.state;
    if (st && typeof st === "object" && st.Failed !== undefined) return setStatus(r, "failed", "Couldn't get it", { why: clip(st.Failed || p.error, 200) });
    if (st === "Cancelled") return setStatus(r, "failed", "It was cancelled");
    if (st === "Queued") return setStatus(r, "waiting", "");
    if (st === "InProgress") { r.percent = Number(p.percent) || 0; return setStatus(r, "downloading", ""); }
    if (st === "Completed" || st === "Importing" || st === "Imported" || st === "ImportSkipped") {
      setStatus(r, "adding", "");
      // The library notices new files by itself; look for it soon.
      setTimeout(() => checkPending().catch(() => {}), 15000).unref?.();
    }
  }

  // Pending requests: done when the song shows up in the library.
  async function checkPending() {
    for (const r of pending()) {
      if (now() - r.at > GIVE_UP_MS) { setStatus(r, "failed", "It never arrived", { why: "timed out" }); continue; }
      const have = await inLibrary(r.title, r.artist).catch(() => null);
      if (have) setStatus(r, "ready", "", { songId: have.id, cover: have.cover });
    }
  }
  let timer = null;
  function start() {
    // Requests still on their way after a restart: listen for their progress again.
    if (pending().length && canRequest()) login().then(watch).catch(() => {});
    if (!timer) { timer = setInterval(() => { if (pending().length) checkPending().catch(() => {}); }, READY_CHECK_MS); timer.unref?.(); }
    return api;
  }
  function stop() { clearInterval(timer); timer = null; if (ws) { ws.onclose = null; ws.close(); ws = null; } }

  const api = { configured, canRequest, ping, home, search, albumSongs, playlistSongs, cover, art, stream, find, request, login,
    requests: (n = 100) => requests.slice(-n).reverse().map((r) => ({ ...publicReq(r), screen: r.screen || "", album: r.album || "", why: r.why || "" })),
    status: () => ({ requests: recentRequests() }), checkPending, onEvent, start, stop };
  return api;
}

module.exports = { createMusic, plainTitle };
