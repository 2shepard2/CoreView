// Timer pop-up: HA timer.* states -> what screens and the Matrix show.
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createTimers, cleanTimer, durationMs } = require("../lib/timers");
const { createApp } = require("../server");

const T = "timer.kitchen_nfc_timer";
const at = (ms) => new Date(ms).toISOString();

function rig(t0 = 1_000_000_000_000) {
  const clock = { t: t0 };
  const states = {};
  const timers = createTimers({ states: () => states, now: () => clock.t });
  const set = (state, attrs = {}) => {
    states[T] = { state, attributes: { friendly_name: "Kitchen NFC Timer", duration: "0:20:00", ...attrs } };
    timers.onStates([T]);
  };
  return { clock, states, timers, set };
}

test("cleanTimer keeps only timer entities and clamps the done time", () => {
  assert.deepEqual(cleanTimer({ enabled: true, entities: [T, T, "light.x", "timer.a; rm"], doneSeconds: 9999 }),
    { enabled: true, entities: [T], doneSeconds: 600 });
  assert.deepEqual(cleanTimer(null), { enabled: false, entities: [], doneSeconds: 60 });
  assert.equal(durationMs("0:20:00"), 1200000);
  assert.equal(durationMs("1 day, 1:00:05"), 90005000);
  assert.equal(durationMs("junk"), null);
});

test("running, paused, finished and cancelled timers", () => {
  const { clock, timers, set } = rig();
  const cfg = cleanTimer({ enabled: true, entities: [T], doneSeconds: 60 });
  set("idle");
  assert.deepEqual(timers.list(cfg), [], "an idle timer seen first is never 'done'");

  const ends = clock.t + 1200000;
  set("active", { finishes_at: at(ends), remaining: "0:20:00", last_transition: "started" });
  const run = timers.list(cfg)[0];
  assert.equal(run.state, "running");
  assert.equal(run.endsAt, ends);
  assert.equal(run.label, "Kitchen Timer");
  assert.equal(run.duration, 1200000);

  set("paused", { remaining: "0:12:30", last_transition: "paused" });
  assert.deepEqual([timers.list(cfg)[0].state, timers.list(cfg)[0].remaining], ["paused", 750000]);

  set("active", { finishes_at: at(ends), last_transition: "started" });
  clock.t = ends;
  set("idle", { last_transition: "finished" });
  const done = timers.list(cfg)[0];
  assert.equal(done.state, "done");
  assert.equal(done.until, ends + 60000);
  clock.t = ends + 61000;
  assert.deepEqual(timers.list(cfg), [], "done disappears after doneSeconds");

  set("active", { finishes_at: at(clock.t + 60000), last_transition: "started" });
  set("idle", { last_transition: "cancelled" });
  assert.deepEqual(timers.list(cfg), [], "cancelled shows nothing");
  assert.deepEqual(timers.list({ ...cfg, enabled: false }), []);
});

test("without last_transition, idle at the end time counts as finished", () => {
  const { clock, timers, set } = rig();
  const cfg = cleanTimer({ enabled: true, entities: [T] });
  set("active", { finishes_at: at(clock.t + 5000) });
  clock.t += 5200;
  set("idle");
  assert.equal(timers.list(cfg)[0].state, "done");
  set("active", { finishes_at: at(clock.t + 600000) });
  clock.t += 1000;
  set("idle");
  assert.deepEqual(timers.list(cfg), [], "idle long before the end = cancelled");
});

test("a screen with the timer pop-up gets the countdown on init and on change", async () => {
  const hass = new EventEmitter();
  hass.states = {}; hass.connected = true; hass.stop = () => {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvs-"));
  fs.writeFileSync(path.join(dir, "agent_token"), "test-agent-token");
  const overlays = { start() { return this; }, stop() {}, listCameras: async () => [] };
  const app = createApp({ DATA_DIR: dir, COOKIE_SECURE: "0", AGENT_TOKEN_FILE: path.join(dir, "agent_token") },
    { overlays, hass, immich: { configured: () => false, album: async () => [] } }).start();
  const d = http.createServer(app.displayHandler).listen(0), a = http.createServer(app.adminHandler).listen(0);
  await Promise.all([new Promise((r) => d.once("listening", r)), new Promise((r) => a.once("listening", r))]);
  const display = `http://127.0.0.1:${d.address().port}`, admin = `http://127.0.0.1:${a.address().port}`;
  const agent = (method, url, body) => fetch(url, { method, headers: { Authorization: "Bearer test-agent-token", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  try {
    const hello = await fetch(`${display}/api/hello`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const { code } = await hello.json();
    const cookie = hello.headers.get("set-cookie").split(";")[0];
    const pair = await agent("POST", `${admin}/api/pair`, { code, name: "ThinkSmart" });
    const id = pair.data.screenId;
    const saved = await agent("PATCH", `${admin}/api/screens/${id}`, { timer: { enabled: true, entities: [T, "light.nope"], doneSeconds: 30 } });
    assert.deepEqual(saved.data.timer, { enabled: true, entities: [T], doneSeconds: 30 });

    const ends = Date.now() + 600000;
    hass.states[T] = { state: "active", attributes: { friendly_name: "Kitchen NFC Timer", finishes_at: at(ends), duration: "0:10:00" } };
    const events = [];
    const ctrl = new AbortController();
    const stream = fetch(`${display}/api/stream`, { headers: { cookie }, signal: ctrl.signal }).then(async (r) => {
      const reader = r.body.getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString();
        for (const m of buf.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)) events.push([m[1], JSON.parse(m[2])]);
        buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
      }
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    const init = events.find(([e]) => e === "init")[1];
    assert.equal(init.timers.length, 1);
    assert.equal(init.timers[0].endsAt, ends);

    hass.states[T] = { state: "idle", attributes: { friendly_name: "Kitchen NFC Timer", last_transition: "cancelled" } };
    hass.emit("change", [T]);
    hass.emit("change", ["sensor.unrelated"]);
    assert.equal((await agent("POST", `${admin}/api/screens/${id}/test-timer`)).status, 200);
    await new Promise((r) => setTimeout(r, 150));
    ctrl.abort();
    await stream;
    const updates = events.filter(([e]) => e === "timers").map(([, x]) => x);
    assert.equal(updates.length, 2, "one for the cancel, one for the test; nothing for unrelated entities");
    assert.deepEqual(updates[0].timers, []);
    assert.equal(updates[1].test, true);
    assert.equal(updates[1].timers[0].state, "running");
  } finally { app.stop(); d.close(); a.close(); }
});

test("the Matrix shows a countdown under alerts and over the clock", () => {
  const { compileScene, cleanTarget, BEACON_DEFAULTS } = require("../lib/matrix");
  const target = cleanTarget({ ...BEACON_DEFAULTS, timer: { enabled: true, entities: [T] } });
  assert.deepEqual(target.timer, { enabled: true, entities: [T], doneSeconds: 60 });
  const now = Date.parse("2026-10-13T18:05:00-07:00");
  const running = { entity: T, label: "Kitchen Timer", state: "running", endsAt: now + 16 * 60000 + 500, duration: 1200000 };
  const s = compileScene(target, {}, {}, now, () => null, [running]);
  assert.equal(s.kind, "countdown");
  assert.equal(s.title, "KITCHEN TIMER");
  assert.equal(s.endsAt, Math.round(running.endsAt / 1000));
  assert.equal(s.duration, 1200);
  assert.match(s.detail, /^DONE AT \d{1,2}:\d{2} [AP]M$/);
  assert.deepEqual(compileScene(target, {}, {}, now + 30000, () => null, [running]), s, "stable while running: no republish every tick");

  const paused = compileScene(target, {}, {}, now, () => null, [{ ...running, state: "paused", remaining: 754000 }]);
  assert.deepEqual([paused.remaining, paused.detail], [754, "PAUSED 12:34"]);
  const done = compileScene(target, {}, {}, now, () => null, [running, { ...running, entity: "timer.b", state: "done", until: now + 1 }]);
  assert.equal(done.state, "done", "a finished timer wins over a running one");

  const banner = { banner: { kind: "alert", text: "Water leak", until: now + 60000 } };
  assert.equal(compileScene(target, {}, banner, now, () => null, [running]).kind, "notification");
  assert.equal(compileScene(target, {}, {}, now, () => null, []).kind, "clock");
});

test("a zone update keeps its location, so the Map stays centred", async () => {
  const hass = new EventEmitter();
  const Z = "zone.school";
  hass.states = { [Z]: { state: "0", attributes: { friendly_name: "School", latitude: 33.45, longitude: -112.34, persons: [] } } };
  hass.connected = true; hass.stop = () => {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvs-"));
  fs.writeFileSync(path.join(dir, "agent_token"), "test-agent-token");
  const overlays = { start() { return this; }, stop() {}, listCameras: async () => [] };
  const app = createApp({ DATA_DIR: dir, COOKIE_SECURE: "0", AGENT_TOKEN_FILE: path.join(dir, "agent_token") },
    { overlays, hass, immich: { configured: () => false, album: async () => [] } }).start();
  const d = http.createServer(app.displayHandler).listen(0), a = http.createServer(app.adminHandler).listen(0);
  await Promise.all([new Promise((r) => d.once("listening", r)), new Promise((r) => a.once("listening", r))]);
  const display = `http://127.0.0.1:${d.address().port}`, admin = `http://127.0.0.1:${a.address().port}`;
  const agent = (method, url, body) => fetch(url, { method, headers: { Authorization: "Bearer test-agent-token", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  try {
    const view = (await agent("POST", `${admin}/api/views`, { name: "Maps" })).data;
    const draft = { ...view.draft, widgets: [{ id: "m", type: "map", x: 0, y: 0, w: 50, h: 50, props: { layer: "traffic", center: Z, zoom: 10 } }] };
    assert.equal((await agent("PUT", `${admin}/api/views/${view.id}/draft`, { draft })).status, 200);
    assert.equal((await agent("POST", `${admin}/api/views/${view.id}/publish`)).status, 200);
    const hello = await fetch(`${display}/api/hello`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const { code } = await hello.json();
    const cookie = hello.headers.get("set-cookie").split(";")[0];
    const pair = await agent("POST", `${admin}/api/pair`, { code, name: "Garage" });
    await agent("PATCH", `${admin}/api/screens/${pair.data.screenId}`, { viewId: view.id });
    const events = [];
    const ctrl = new AbortController();
    const stream = fetch(`${display}/api/stream`, { headers: { cookie }, signal: ctrl.signal }).then(async (r) => {
      const reader = r.body.getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString();
        for (const m of buf.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)) events.push([m[1], JSON.parse(m[2])]);
        buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
      }
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    hass.states[Z] = { state: "1", attributes: { ...hass.states[Z].attributes, persons: ["person.kid"] } };
    hass.emit("change", [Z]);
    await new Promise((r) => setTimeout(r, 150));
    ctrl.abort();
    await stream;
    const upd = events.filter(([e]) => e === "states").map(([, x]) => x[Z]).find(Boolean);
    assert.ok(upd, "the screen got the zone update");
    assert.equal(upd.state, "1");
    assert.equal(upd.attributes.latitude, 33.45);
    assert.equal(upd.attributes.longitude, -112.34);
    assert.equal(upd.attributes.persons, undefined, "who is in a zone never goes out");
  } finally { app.stop(); d.close(); a.close(); }
});

// Google speaker timers: the shape the community Google Home integration
// reported on a real speaker (three timers, one named by voice).
const G = "sensor.kitchen_speaker_timers";
function speaker(t0 = 1_800_000_000_000) {
  const clock = { t: t0 };
  const states = {};
  const timers = createTimers({ states: () => states, now: () => clock.t });
  const set = (list) => {
    states[G] = { state: list.length ? at(list[0].fire_time * 1000) : "unavailable",
      attributes: { friendly_name: "Kitchen speaker Timers", device_class: "timestamp", next_timer_status: list.length ? list[0].status : "none", timers: list } };
    timers.onStates([G]);
  };
  const timer = (id, minutes, status = "set", label = null) => ({ timer_id: `timer/${id}`, fire_time: Math.round((t0 + minutes * 60000) / 1000),
    local_time: "x", local_time_iso: "x", duration: `0:${String(minutes).padStart(2, "0")}:00`, remaining: null, status, label });
  return { clock, timers, set, timer };
}

test("cleanTimer accepts a Google speaker's timers sensor", () => {
  assert.deepEqual(cleanTimer({ enabled: true, entities: [G, T, "switch.x"] }).entities, [G, T]);
});

test("a speaker's timers each get a card, soonest first, named as spoken", () => {
  const { timers, set, timer, clock } = speaker();
  const cfg = cleanTimer({ enabled: true, entities: [G], doneSeconds: 60 });
  set([timer("c", 10, "set", "pasta"), timer("a", 3), timer("b", 5)]);
  const list = timers.list(cfg);
  assert.deepEqual(list.map((x) => [x.label, x.state, x.endsAt - clock.t, x.duration]),
    [["3 min timer", "running", 180000, 180000], ["5 min timer", "running", 300000, 300000], ["Pasta", "running", 600000, 600000]]);
  assert.equal(new Set(list.map((x) => x.entity)).size, 3, "each card has its own key");
  assert.ok(list.every((x) => x.entity.startsWith(`${G}#`)));
});

test("cancelled speaker timers vanish; ringing shows as done until stopped", () => {
  const { timers, set, timer, clock } = speaker();
  const cfg = cleanTimer({ enabled: true, entities: [G], doneSeconds: 60 });
  set([timer("a", 3), timer("b", 5)]);
  set([timer("b", 5)]);
  assert.deepEqual(timers.list(cfg).map((x) => x.label), ["5 min timer"]);
  clock.t += 5 * 60000;
  set([timer("b", 5, "ringing")]);
  const [ringing] = timers.list(cfg);
  assert.equal(ringing.state, "done");
  assert.ok(ringing.until >= clock.t + 5 * 60000, "stays up while the speaker rings, not just doneSeconds");
  set([timer("c", 10), timer("b", 0, "ringing")]);
  assert.deepEqual(timers.list(cfg).map((x) => x.state), ["done", "running"], "a ringing card keeps its place in front");
  set([]);
  assert.deepEqual(timers.list(cfg), [], "stopped on the speaker: gone, and 'unavailable' with no timers is not an error");
  assert.deepEqual(timers.list({ ...cfg, doneSeconds: 0 }), []);
  set([timer("x", 1, "ringing")]);
  assert.deepEqual(timers.list({ ...cfg, doneSeconds: 0 }), [], "doneSeconds 0 = no Done card");
});

test("paused speaker timers and junk entries", () => {
  const { timers, set, timer } = speaker();
  const cfg = cleanTimer({ enabled: true, entities: [G, T] });
  set([{ ...timer("p", 8, "paused"), remaining: "0:04:30" }, null, "junk", { status: "set" }, { ...timer("q", 2), label: "  " }]);
  assert.deepEqual(timers.list(cfg).map((x) => [x.label, x.state, x.remaining || null]), [["2 min timer", "running", null], ["8 min timer", "paused", 270000]]);
});
