// Home Assistant timers (timer.*) for the timer pop-up on screens and the
// countdown on the Matrix. V1 showed the timer's `remaining` attribute, which
// HA only updates on pause, so it never counted. Here the end time goes to the
// screen (or the Beacon) and it counts down by itself.
//
// A timer is "running" (active), "paused", or "done" for a while after it
// finished. Cancelling one makes it disappear straight away. HA's
// `last_transition` attribute tells finished from cancelled; without it, a
// timer that goes idle within a few seconds of its end time counts as finished.
//
// Google speakers (the community "Google Home" integration) put all of a
// speaker's voice timers in one sensor: attribute `timers` is a list of
// { timer_id, fire_time (epoch s), duration "H:MM:SS", status "set" | "paused"
// | "ringing", label (the spoken name) | null, remaining }. Each becomes its own
// card. With no timers the sensor's state is "unavailable" and the list empty:
// that means "no timers", not a fault. A ringing timer shows as done until
// someone stops it on the speaker.
const ENTITY = /^(timer|sensor)\.[a-z0-9_]+$/;
const RINGING_MS = 10 * 60 * 1000;
const DEFAULT_TIMER = { enabled: false, entities: [], doneSeconds: 60 };

function cleanTimer(input) {
  const o = input && typeof input === "object" ? input : {};
  const list = Array.isArray(o.entities) ? o.entities.filter((e) => typeof e === "string" && ENTITY.test(e)) : [];
  const n = Math.round(Number(o.doneSeconds));
  return {
    enabled: o.enabled === true,
    entities: [...new Set(list)].slice(0, 4),
    doneSeconds: Number.isFinite(n) ? Math.min(600, Math.max(0, n)) : DEFAULT_TIMER.doneSeconds
  };
}

// "1:05:30" (HA's duration/remaining format, maybe with a day part) -> ms.
function durationMs(v) {
  const m = /^(?:(\d+) days?, )?(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(String(v || ""));
  if (!m) return null;
  return (((Number(m[1] || 0) * 24 + Number(m[2])) * 60 + Number(m[3])) * 60 + Number(m[4])) * 1000;
}

// 300000 -> "5 min", 5400000 -> "1 h 30 min", 45000 -> "45 s".
function minutesText(ms) {
  const sec = Math.round(ms / 1000), h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (!h && !m) return `${sec} s`;
  return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

function labelOf(s, entity) {
  const name = s && s.attributes && s.attributes.friendly_name;
  return String(name || entity.slice(6).replace(/_/g, " ")).replace(/\s*\bNFC\b\s*/i, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}

function createTimers({ states = () => ({}), now = Date.now } = {}) {
  const last = new Map(); // entity -> last state seen
  const ends = new Map(); // entity -> end time while it ran (idle states drop finishes_at)
  const done = new Map(); // entity -> finished at (ms)

  // HA changed some entities: catch timers that just finished.
  function onStates(ids) {
    for (const id of ids) {
      if (!id.startsWith("timer.") || !ENTITY.test(id)) continue;
      const s = states()[id];
      const state = s ? s.state : undefined;
      const prev = last.get(id);
      last.set(id, state);
      const a = (s && s.attributes) || {};
      if (state === "active" || state === "paused") {
        done.delete(id);
        if (state === "active") ends.set(id, Date.parse(a.finishes_at || ""));
        continue;
      }
      if (state !== "idle" || (prev !== "active" && prev !== "paused")) continue;
      const end = ends.get(id);
      const finished = a.last_transition ? a.last_transition === "finished"
        : prev === "active" && Number.isFinite(end) && Math.abs(now() - end) < 5000;
      if (finished) done.set(id, now());
      else done.delete(id);
    }
  }

  // A Google speaker's timers, one card each.
  function speakerTimers(entity, s, doneSeconds) {
    const list = Array.isArray(s.attributes && s.attributes.timers) ? s.attributes.timers : [];
    const out = [];
    for (const t of list) {
      if (!t || typeof t !== "object") continue;
      const duration = durationMs(t.duration);
      const fire = Number(t.fire_time) * 1000;
      const spoken = typeof t.label === "string" && t.label.trim() ? t.label.trim() : "";
      const label = (spoken ? spoken.charAt(0).toUpperCase() + spoken.slice(1) : duration ? `${minutesText(duration)} timer` : "Timer").slice(0, 40);
      const base = { entity: `${entity}#${String(t.timer_id || out.length).slice(-36)}`, label, duration };
      if (t.status === "set" && Number.isFinite(fire) && fire > 0) out.push({ ...base, state: "running", endsAt: fire });
      else if (t.status === "paused") { const remaining = durationMs(t.remaining); if (remaining !== null) out.push({ ...base, state: "paused", remaining }); }
      else if (t.status === "ringing" && doneSeconds > 0) {
        const at = Number.isFinite(fire) && fire > 0 ? fire : now();
        out.push({ ...base, state: "done", doneAt: at, until: Math.max(at + doneSeconds * 1000, now() + RINGING_MS) });
      }
    }
    // Soonest first; a ringing card keeps its place, paused ones go last.
    const at = (x) => x.endsAt || x.doneAt || Infinity;
    return out.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  }

  // What to show for one timer right now, or null.
  function info(entity, doneSeconds) {
    const s = states()[entity];
    if (!s) return null;
    if (entity.startsWith("sensor.")) return null;
    const a = s.attributes || {};
    const base = { entity, label: labelOf(s, entity), duration: durationMs(a.duration) };
    if (s.state === "active") {
      const endsAt = Date.parse(a.finishes_at || "");
      return Number.isFinite(endsAt) ? { ...base, state: "running", endsAt } : null;
    }
    if (s.state === "paused") {
      const remaining = durationMs(a.remaining);
      return remaining === null ? null : { ...base, state: "paused", remaining };
    }
    const at = done.get(entity);
    if (at && doneSeconds > 0 && now() < at + doneSeconds * 1000) return { ...base, state: "done", doneAt: at, until: at + doneSeconds * 1000 };
    return null;
  }

  function list(cfg) {
    if (!cfg || !cfg.enabled) return [];
    const out = [];
    for (const e of cfg.entities) {
      const s = states()[e];
      if (e.startsWith("sensor.")) { if (s) out.push(...speakerTimers(e, s, cfg.doneSeconds)); }
      else { const x = info(e, cfg.doneSeconds); if (x) out.push(x); }
    }
    return out;
  }

  return { onStates, info, list };
}

module.exports = { createTimers, cleanTimer, durationMs, DEFAULT_TIMER };
