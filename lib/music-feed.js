// The Music visualizer's data: one long-lived connection to a "music feed"
// (MUSIC_FEED_URL), a small service that turns a music server's live sound
// data into newline-delimited JSON:
//
//   {"state": {connected, playing, track, colors}}
//   {"frames": [[at, level, [bands]], ...], "hits": [[at, strength, beat], ...]}
//   {"clear": true}     skip / stop: drop what is queued
//   {"ping": 1}
//
// `at` is wall-clock ms for the moment the speaker plays that sound, usually
// several seconds ahead, so screens can draw it on time whatever the network does.
const { EventEmitter } = require("node:events");

const SILENT_MS = 20000;      // no line (not even a ping) for this long: reconnect
const KEEP_MS = 60000, MAX_FRAMES = 2400;
const ART_ID = /^[0-9a-f]{24}$/;
const IMAGE = /^image\/(jpeg|png|webp)$/;

const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const str = (v) => (typeof v === "string" ? v.slice(0, 200) : "");
const color = (v) => (Array.isArray(v) && v.length === 3 ? v.map((n) => Math.round(num(n, 0, 255))) : null);

function cleanState(s) {
  const t = s && s.track, c = (s && s.colors) || {};
  return {
    ok: Boolean(s && s.connected), playing: Boolean(s && s.playing),
    track: t && t.title ? { title: str(t.title), artist: str(t.artist), album: str(t.album), art: ART_ID.test(t.art || "") ? t.art : null,
      at: Number(t.at) || 0, startedAt: Number.isFinite(t.startedAt) ? t.startedAt : null, duration: Number.isFinite(t.duration) ? t.duration : null, moving: Boolean(t.moving) } : null,
    colors: { primary: color(c.primary), accent: color(c.accent), light: color(c.on_dark), dark: color(c.background_dark) }
  };
}
const cleanFrame = (f) => (Array.isArray(f) && Number.isFinite(f[0]) && Array.isArray(f[2]) && f[2].length <= 64
  ? [Math.round(f[0]), Math.round(num(f[1], 0, 255)), f[2].map((n) => Math.round(num(n, 0, 255)))] : null);
const cleanHit = (h) => (Array.isArray(h) && Number.isFinite(h[0]) ? [Math.round(h[0]), Math.round(num(h[1], 0, 255)), num(h[2], 0, 2)] : null);

// Emits "message" with what screens should get: {state}, {frames, hits} or {clear}.
function createMusicFeed({ url, fetchImpl = fetch, log = () => {}, now = Date.now, retryMs = 5000 }) {
  const base = String(url || "").replace(/\/+$/, "");
  const bus = new EventEmitter();
  let state = cleanState(null), frames = [], hits = [], stopped = true, abort = null, timer = null, heard = 0, failing = false;

  const say = (m) => bus.emit("message", m);
  function trim() {
    const t = now(), keep = (x) => x[0] > t - 300 && x[0] < t + KEEP_MS;
    frames = frames.filter(keep).slice(-MAX_FRAMES);
    hits = hits.filter(keep).slice(-MAX_FRAMES);
  }
  function setState(next) {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    say({ state });
  }
  function onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch (_e) { return; }
    if (!m || typeof m !== "object") return;
    if (m.clear) { frames = []; hits = []; say({ clear: true }); }
    if (m.state) setState(cleanState(m.state));
    if (m.frames || m.hits) {
      const f = (m.frames || []).map(cleanFrame).filter(Boolean), h = (m.hits || []).map(cleanHit).filter(Boolean);
      if (!f.length && !h.length) return;
      frames.push(...f); hits.push(...h);
      trim();
      say({ frames: f, hits: h });
    }
  }
  async function run() {
    while (!stopped) {
      const ctl = abort = new AbortController();
      heard = now();
      const watch = setInterval(() => { if (now() - heard > SILENT_MS) ctl.abort(); }, 5000);
      try {
        const r = await fetchImpl(base + "/feed", { signal: ctl.signal });
        if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
        if (failing) log("music feed: connected again");
        failing = false;
        const decoder = new TextDecoder();
        let rest = "";
        for await (const part of r.body) {
          heard = now();
          rest += decoder.decode(part, { stream: true });
          const lines = rest.split("\n");
          rest = lines.pop();
          if (rest.length > 1e6) throw new Error("line too long");
          for (const l of lines) if (l) onLine(l);
        }
        throw new Error("feed closed");
      } catch (err) {
        if (!stopped && !failing) { failing = true; log(`music feed: ${err.message}; retrying`); }
      } finally { clearInterval(watch); }
      frames = []; hits = [];
      setState(cleanState(null));
      if (!stopped) await new Promise((done) => { timer = setTimeout(done, retryMs); });
    }
  }
  return {
    on: (ev, fn) => bus.on(ev, fn),
    start() { if (stopped && base) { stopped = false; run(); } return this; },
    stop() { stopped = true; if (abort) abort.abort(); clearTimeout(timer); },
    // For a screen that joins mid-song: everything it needs to catch up.
    snapshot() { trim(); return { state, frames, hits }; },
    async art(id) {
      if (!ART_ID.test(id) || !state.track || state.track.art !== id) return null;
      const r = await fetchImpl(`${base}/art/${id}`, { signal: AbortSignal.timeout(12000) });
      return r.ok && IMAGE.test((r.headers.get("content-type") || "").split(";")[0]) ? r : null;
    }
  };
}

module.exports = { createMusicFeed };
