// Local preview with fake Immich and Home Assistant (no lab secrets needed).
// FRIGATE_URL=http://frigate.local:5000 uses a real Frigate read-only;
// PROMETHEUS_URL=http://prometheus.local:9090 a real Prometheus (Terrarium).
//   node scripts/dev-mock.js            -> display :3296, studio :3297
// Sample photos are generated once into /tmp/cvs-dev-photos (needs python3 + PIL).
// DEMO_MEDIA=/folder adds a fuller made-up family with pictures (scripts/demo-family.js);
// DEMO_HOST=0.0.0.0 listens beyond this machine (e.g. in a container).
// FIREWALL_STATE=healthy|warm|hot|disk-full|offline|no-temp selects a fully
// local Terrarium fixture, independent of Prometheus or other lab services.
// TERRARIUM_SCENE adds the optional grow light (UPS) and seed vault (backup
// server): calm|on-battery|battery-low|ups-missing|vault-stale|vault-failed|
// vault-full|vault-gone|plain (neither configured). Default: calm.
function terrariumFixture(state = "healthy", scene = "calm") {
  const variants = { healthy: {}, warm: { temp: 84 }, hot: { temp: 93 },
    "disk-full": { disk: 0.94 }, offline: { up: false }, "no-temp": { temp: null } };
  if (!Object.hasOwn(variants, state)) throw new Error("Unknown FIREWALL_STATE: " + state);
  const fx = buildTerrarium(state, variants, scene), { extraStores = [], ...rest } = fx;
  rest.stores = rest.stores.concat(extraStores);
  return rest;
}
function buildTerrarium(state, variants, scene) {
  return { ok: true, at: Date.now(),
    firewall: { up: true, temp: 48, disk: 0.14, mem: 0.36, swap: 0, load: 0.18, uptime: 864000,
      label: "OPNsense", name: "gateway", note: "10.0.0.1 · mini PC", alertPrefix: "Opnsense", ...variants[state] },
    hosts: [1, 3, 5, 6].map((n) => ({ name: "pve0" + n, label: "host 0" + n, up: true, cpu: 0.12, mem: 0.4, temp: 42,
      running: 6, uptimeDays: 10, guests: Array.from({ length: 6 }, (_, i) => ({ id: n * 100 + i, name: "guest-" + n + "-" + i, type: "lxc", up: true })),
      storage: { localUsed: 0.35, disks: [], poolsDegraded: [] } })),
    services: ["dns", "immich", "home-assistant", "gitea"].map((name) => ({ name, category: "home", core: true, host: "guest-1-0", up: true })),
    tank: { used: 0.4, poolsDegraded: [] }, stores: [{ name: "tank", label: "tank", note: "photos & media (sample)", up: true, used: 0.4, size: 8e12 }],
    internet: { down: 940, up: 40, ping: 12 }, alerts: [], ...terrariumExtras(scene) };
}
function terrariumExtras(scene) {
  const now = Date.now(), h = 3600000;
  const power = { up: true, load: 52, charge: 100, runtime: 780, onBattery: false, lowBattery: false, shutdown: false, voltage: 121, label: "UPS", note: "Sample UPS" };
  const task = (agoH, ok = true, failures24h = 0) => ({ at: now - agoH * h, ok, failures24h });
  const vault = { up: true, fresh: true, used: 0.45, size: 5e11, snapshots: 30, guests: 24, verifyFailed: 0, lastBackupAt: now - 6 * h, stale: [],
    tasks: { backup: task(6), verify: task(9), garbage_collection: task(8), prunejob: task(10) }, stores: ["backup-ssd"], staleDays: 8,
    label: "backup01", note: "Sample backup server" };
  const store = { name: "backup-ssd", label: "SSD", note: "file share", up: true, used: 0.44, size: 1.9e12 };
  const scenes = {
    calm: {}, plain: null,
    "on-battery": { power: { onBattery: true, runtime: 660, voltage: 0 } },
    "battery-low": { power: { onBattery: true, lowBattery: true, charge: 18, runtime: 140, voltage: 0 } },
    "ups-missing": { power: { up: false, load: null, charge: null, runtime: null } },
    "vault-stale": { vault: { stale: [{ id: 104, name: "guest-1-4", days: 12 }, { id: 302, name: "guest-3-2", days: 9 }] } },
    "vault-failed": { vault: { verifyFailed: 1, tasks: { backup: task(6, false, 1), verify: task(9), garbage_collection: task(8), prunejob: task(10) } } },
    "vault-full": { vault: { used: 0.97 } },
    "vault-gone": { vault: { up: false, fresh: false } }
  };
  if (!Object.hasOwn(scenes, scene)) throw new Error("Unknown TERRARIUM_SCENE: " + scene);
  if (scenes[scene] === null) return { power: null, vault: null };
  return { power: { ...power, ...(scenes[scene].power || {}) }, vault: { ...vault, ...(scenes[scene].vault || {}) }, extraStores: [store] };
}
// STATION_SCENE selects deterministic, local-only transit-map smoke stories.
function stationFixture(scene = "healthy") {
  if (scene === "missing") return null;
  const d = terrariumFixture("healthy", "plain");
  switch (scene) {
    case "healthy": break;
    case "real-size":
    case "real-size-healthy":
      // Fictional, deliberately long labels; no real household data.
      d.services = Array.from({ length: 32 }, (_, i) => ({
        name: "sample-service-" + i,
        label: ["Household automation", "Family photo library", "Community document archive", "Weekend recipe collection"][i % 4] + " " + (i + 1),
        category: i < 8 ? "home" : "apps", core: i < 8, up: true
      }));
      // The last, non-core service must still become the most obvious stop.
      if (scene === "real-size") d.services[31].up = false;
      d.stores.push({ name: "archive", label: "Archive", up: true, used: 0.5 },
        { name: "backup", label: "Backup", up: true, used: 0.3 });
      break;
    case "host-hot": d.hosts[0].temp = 90; break;
    case "host-busy": d.hosts[0].cpu = 0.9; break;
    case "host-down": d.hosts[0].up = false; break;
    case "service-down": d.services[0].up = false; break;
    case "storage-warn": d.stores[0].used = 0.9; break;
    case "storage-full": d.stores[0].used = 0.97; break;
    case "storage-degraded": d.stores[0].poolsDegraded = ["sample-pool"]; break;
    case "storage-down": d.stores[0].up = false; break;
    case "gateway-hot": d.firewall.temp = 84; break;
    case "gateway-full": d.firewall.disk = 0.86; break;
    case "gateway-down": d.firewall.up = false; break;
    case "internet-slow": d.internet.ping = 150; break;
    case "internet-missing": d.internet.ping = null; break;
    case "partial": d.services[0].up = null; break;
    case "stale": d.at -= 180001; break;
    case "failed": d.ok = false; break;
    default: throw new Error("Unknown STATION_SCENE: " + scene);
  }
  return d;
}
module.exports = { terrariumFixture, stationFixture };
if (require.main === module) {
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { createApp } = require("../server");
const { createNews } = require("../lib/news");
const { createScores } = require("../lib/scores");
const { createLive } = require("../lib/live");

// Fake clock for smoke scripts (Daybreak's sunrise/sunset scenes): POST
// /dev/clock {"at": "<ISO time>"} moves the server's clock, and screens follow
// it through serverTime. {"at": null} goes back to real time.
const realNow = Date.now.bind(Date);
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;

const photoDir = "/tmp/cvs-dev-photos";
if (!process.env.DEMO_MEDIA && !fs.existsSync(path.join(photoDir, "done"))) {
  fs.mkdirSync(photoDir, { recursive: true });
  execFileSync("python3", ["-c", `
from PIL import Image, ImageDraw, ImageFont
import colorsys, os
out = ${JSON.stringify(photoDir)}
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 90)
except Exception:
    font = ImageFont.load_default()
for i in range(8):
    w, h = (1440, 1080) if i % 3 else (1080, 1440)
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        r, g, b = colorsys.hsv_to_rgb((i / 8 + y / h * 0.25) % 1, 0.55, 0.35 + 0.45 * y / h)
        d.line([(0, y), (w, y)], fill=(int(r*255), int(g*255), int(b*255)))
    d.ellipse([w*0.55, h*0.1, w*0.9, h*0.1 + w*0.35], fill=(255, 230, 160))
    d.text((60, h - 180), "Sample photo %d" % (i + 1), fill=(255, 255, 255), font=font)
    img.save(os.path.join(out, "%d.jpg" % i), quality=82)
open(os.path.join(out, "done"), "w").write("ok")
`]);
}
const ALBUM = "0e1d2c3b-4a59-6877-8695-a4b3c2d1e0f0";
const photos = Array.from({ length: 8 }, (_, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`, date: `20${15 + i}-0${(i % 9) + 1}-1${i}T12:00:00`,
  place: ["Lisbon, Portugal", "Banff, Canada", "Kyoto, Japan", null][i % 4], portrait: i % 3 === 0
}));
const immich = {
  configured: () => true,
  listAlbums: async () => [{ id: ALBUM, name: "Family Frame (sample)", count: photos.length, thumb: photos[1].id },
    { id: "1e1d2c3b-4a59-6877-8695-a4b3c2d1e0f0", name: "Grandma's Whiteboard (sample)", count: 0, thumb: null }],
  album: async (id) => (id === ALBUM ? photos : []),
  preview: async (id) => {
    const i = photos.findIndex((p) => p.id === id);
    return i < 0 ? null : { body: fs.readFileSync(path.join(photoDir, `${i}.jpg`)), type: "image/jpeg" };
  }
};

// Fake HA: live object for subscriptions + REST for the entity picker.
const states = {
  "weather.forecast_home": { state: "sunny", attributes: { friendly_name: "Forecast Home", temperature: 95, temperature_unit: "°F" } },
  "sensor.living_room_temperature": { state: "76.4", attributes: { friendly_name: "Living Room Temperature", unit_of_measurement: "°F", device_class: "temperature" } },
  "binary_sensor.front_door": { state: "off", attributes: { friendly_name: "Front Door", device_class: "door" } },
  "sensor.washer_status": { state: "Running", attributes: { friendly_name: "Washer" } },
  "sensor.openweathermap_temperature": { state: "96.4", attributes: { unit_of_measurement: "°F" } },
  "sensor.indoor_temperature_average": { state: "75.8", attributes: { unit_of_measurement: "°F" } },
  "input_text.coreview_alert_text": { state: "", attributes: {} },
  "input_text.coreview_notification_text": { state: "", attributes: {} },
  "input_text.coreview_marquee_text": { state: "", attributes: {} },
  // Household (V2.2 board widgets)
  "person.alex": { state: "home", attributes: { friendly_name: "Alex" }, last_changed: new Date(Date.now() - 50 * 60000).toISOString() },
  "person.jordan": { state: "not_home", attributes: { friendly_name: "Jordan" }, last_changed: new Date(Date.now() - 130 * 60000).toISOString() },
  "person.sam": { state: "School", attributes: { friendly_name: "Sam" }, last_changed: new Date(Date.now() - 300 * 60000).toISOString() },
  "person.riley": { state: "home", attributes: { friendly_name: "Riley" }, last_changed: new Date(Date.now() - 600 * 60000).toISOString() },
  // Demo home location (a city centre, not a house), for Daybreak and maps.
  "zone.home": { state: "0", attributes: { friendly_name: "Home", latitude: 39.7392, longitude: -104.9903, radius: 100 } },
  "sun.sun": { state: "above_horizon", attributes: { friendly_name: "Sun", next_rising: new Date(Date.now() + 15 * 3600e3).toISOString(), next_setting: new Date(Date.now() + 4 * 3600e3).toISOString() } },
  "todo.shopping_list": { state: "3", attributes: { friendly_name: "Shopping List" } },
  "todo.sam_s_chores": { state: "2", attributes: { friendly_name: "Sam's chores" } },
  "todo.riley_s_chores": { state: "1", attributes: { friendly_name: "Riley's chores" } },
  "input_datetime.dogs_last_out": { state: "", attributes: { friendly_name: "Dogs last out" } },
  "input_number.dogs_out_reminder_minutes": { state: "90", attributes: { friendly_name: "Dogs reminder" } },
  "script.record_dogs_out": { state: "off", attributes: { friendly_name: "Record dogs out" } },
  "vacuum.gary": { state: "docked", attributes: { friendly_name: "Gary", battery_level: 100 } },
  "calendar.family": { state: "off", attributes: { friendly_name: "Family" } },
  "calendar.birthdays": { state: "off", attributes: { friendly_name: "Birthdays" } },
  "calendar.grandma": { state: "off", attributes: { friendly_name: "Grandma" } },
  "climate.living": { state: "cool", attributes: { friendly_name: "Living thermostat", current_temperature: 75 } },
  // Laundry (Status tile) and the garage door (status icons)
  "input_boolean.washer_active": { state: "on", attributes: { friendly_name: "Washer running" }, last_changed: new Date(Date.now() - 25 * 60000).toISOString() },
  "input_text.washer_status": { state: "Washing · about 20 min left", attributes: { friendly_name: "Washer status" } },
  "input_boolean.dryer_active": { state: "off", attributes: { friendly_name: "Dryer running" } },
  "input_text.dryer_status": { state: "", attributes: { friendly_name: "Dryer status" } },
  "binary_sensor.garage_door": { state: "off", attributes: { friendly_name: "Garage Door", device_class: "garage_door" } },
  // Aquarium extras
  "binary_sensor.back_window": { state: "off", attributes: { friendly_name: "Back Window", device_class: "window" } },
  "binary_sensor.laundry_leak": { state: "off", attributes: { friendly_name: "Laundry Leak", device_class: "moisture" } },
  // Team scores: two made-up Team Tracker sensors (a next game and a bye week)
  "sensor.team_falcons": { state: "PRE", attributes: { friendly_name: "Falcons", sport: "football", league: "NFL", team_abbr: "FAL", team_name: "Falcons", team_colors: ["#a71930", "#000000"], team_record: "6-3", team_homeaway: "home", opponent_abbr: "RVB", opponent_name: "Rivertown Bears", opponent_colors: ["#0b162a", "#c83803"], date: new Date(Date.now() + 26 * 3600e3).toISOString(), tv_network: "FOX" } },
  "sensor.team_comets": { state: "BYE", attributes: { friendly_name: "Comets", team_abbr: "COM", team_name: "Comets" } }
};
{ // dogs went out 70 minutes ago (house-local, no offset, like HA)
  const d = new Date(Date.now() - 70 * 60000), p = (n) => String(n).padStart(2, "0");
  states["input_datetime.dogs_last_out"].state = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
}
const lists = {
  "todo.shopping_list": [{ uid: "s1", summary: "Milk", status: "needs_action" }, { uid: "s2", summary: "Bananas", status: "needs_action" }, { uid: "s3", summary: "Dog food", status: "needs_action" }],
  "todo.sam_s_chores": [{ uid: "k1", summary: "Litter box", status: "needs_action" }, { uid: "k2", summary: "Unload dishwasher", status: "completed" }, { uid: "k3", summary: "Feed cat", status: "needs_action" }],
  "todo.riley_s_chores": [{ uid: "c1", summary: "Trash to the curb", status: "needs_action" }]
};
const dayIso = (n, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, m, 0, 0); return d; };
const localStr = (d) => { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`; };
const dateStr = (d) => localStr(d).slice(0, 10);
const calendars = {
  "calendar.family": [
    { uid: "e1", summary: "Soccer practice", start: { dateTime: dayIso(0, 17, 30).toISOString() }, end: { dateTime: dayIso(0, 18, 30).toISOString() } },
    { uid: "e2", summary: "Trash night", rrule: "FREQ=WEEKLY", recurrence_id: "20261010", start: { dateTime: dayIso(0, 19).toISOString() }, end: { dateTime: dayIso(0, 20).toISOString() } },
    { uid: "e3", summary: "Dentist (Riley)", start: { dateTime: dayIso(1, 9).toISOString() }, end: { dateTime: dayIso(1, 10).toISOString() } },
    { uid: "e4", summary: "Grandparents visit", start: { date: dateStr(dayIso(3, 0)) }, end: { date: dateStr(dayIso(5, 0)) } },
    { uid: "e5", summary: "School pictures", start: { dateTime: dayIso(9, 8).toISOString() }, end: { dateTime: dayIso(9, 9).toISOString() } }
  ],
  "calendar.grandma": [
    { uid: "g1", summary: "Hair appt", start: { dateTime: dayIso(0, 10, 30).toISOString() }, end: { dateTime: dayIso(0, 11, 30).toISOString() } },
    { uid: "g2", summary: "Book club", start: { dateTime: dayIso(0, 18).toISOString() }, end: { dateTime: dayIso(0, 19).toISOString() } },
    { uid: "g3", summary: "Dr. Patel", start: { dateTime: dayIso(2, 9, 15).toISOString() }, end: { dateTime: dayIso(2, 10, 15).toISOString() } }
  ],
  "calendar.birthdays": [{ uid: "b1", summary: "Max's birthday", rrule: "FREQ=YEARLY", recurrence_id: "x", start: { date: dateStr(dayIso(12, 0)) }, end: { date: dateStr(dayIso(13, 0)) } }]
};
const calls = []; // what the screen asked Home Assistant to do (the smoke test reads /dev/calls)
const bus = new EventEmitter();
const hass = {
  states, connected: true, on: bus.on.bind(bus), stop() {},
  async calendar(entity, start, end) {
    return (calendars[entity] || []).filter((e) => (e.end.dateTime || e.end.date + "T00:00") > start && (e.start.dateTime || e.start.date + "T00:00") < end);
  },
  async command(p) {
    calls.push(p);
    if (p.type === "calendar/event/create") {
      const e = p.event, allDay = !String(e.dtstart).includes("T");
      (calendars[p.entity_id] = calendars[p.entity_id] || []).push({ uid: "n" + calls.length, summary: e.summary, rrule: e.rrule,
        start: allDay ? { date: e.dtstart } : { dateTime: new Date(e.dtstart).toISOString() }, end: allDay ? { date: e.dtend } : { dateTime: new Date(e.dtend).toISOString() } });
    }
    if (p.type === "calendar/event/delete") calendars[p.entity_id] = (calendars[p.entity_id] || []).filter((e) => e.uid !== p.uid);
    return null;
  },
  async callService(domain, service, data, returnResponse) {
    calls.push({ domain, service, data });
    const id = data.entity_id;
    if (domain === "todo" && service === "get_items") return { [id]: { items: lists[id] || [] } };
    if (domain === "weather" && service === "get_forecasts") {
      const out = [];
      for (let i = 0; i < 24; i++) out.push({ datetime: new Date(Date.now() + i * 3600e3).toISOString(), temperature: 95 - Math.abs(i - 4) * 2, templow: 70, condition: "sunny", precipitation_probability: i === 7 ? 50 : 5 });
      return { [id]: { forecast: out } };
    }
    if (domain === "todo" && service === "add_item") { lists[id].push({ uid: "u" + calls.length, summary: data.item, status: "needs_action" }); states[id].state = String(lists[id].filter((x) => x.status !== "completed").length); bus.emit("change", [id]); }
    if (domain === "todo" && service === "update_item") { const it = lists[id].filter((x) => x.uid === data.item)[0]; if (it) it.status = data.status; states[id].state = String(lists[id].filter((x) => x.status !== "completed").length); bus.emit("change", [id]); }
    if (domain === "script" && id === "script.record_dogs_out") {
      const d = new Date(), p = (n) => String(n).padStart(2, "0");
      states["input_datetime.dogs_last_out"].state = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
      bus.emit("change", ["input_datetime.dogs_last_out"]);
    }
    if (domain === "vacuum") { states[id].state = service === "start" ? "cleaning" : "returning"; bus.emit("change", [id]); }
    return returnResponse ? {} : null;
  },
  async rest() { return { ok: false, status: 404, headers: new Map() }; }
};
const demo = process.env.DEMO_MEDIA ? require("./demo-family").applyDemo({ dir: process.env.DEMO_MEDIA, states, lists, calendars, hass, dayIso, dateStr, emit: (ids) => bus.emit("change", ids) }) : null;
setInterval(() => {
  states["sensor.living_room_temperature"].state = (74 + Math.random() * 4).toFixed(1);
  states["binary_sensor.front_door"].state = Math.random() < 0.3 ? "on" : "off";
  bus.emit("change", ["sensor.living_room_temperature", "binary_sensor.front_door"]);
}, 5000);
// Fake Matrix: an in-process MQTT stand-in whose "Beacon" heartbeats and acks.
const mbus = new EventEmitter();
const mqtt = {
  connected: true, on: mbus.on.bind(mbus), subscribe() {}, start() { setTimeout(() => mbus.emit("status", true), 50); }, stop() {},
  publish(topic, payload) {
    const body = JSON.parse(payload);
    setTimeout(() => mbus.emit("message", topic.replace(/state$/, "ack"), Buffer.from(JSON.stringify({ revision: body.revision, ok: true }))), 100);
    return true;
  }
};
const beat = () => mbus.emit("message", "home/signage/matrix/coreview-beacon/status", Buffer.from(JSON.stringify({ online: true, width: 96, height: 32, features: ["clock"] })));
setTimeout(beat, 200); setInterval(beat, 30000);
// NEWS_SCENE selects the fake news feeds served at /dev/feed/<a-f>.xml (Headlines
// widget): ok (default), one-down (b.xml answers 500), all-down, empty (valid
// feeds with no items), real-size (30 items per feed, very long headlines).
// Local-only, fictional Parker-family headlines; a is RSS, b is Atom.
function newsFeed(name, scene = "ok", now = Date.now()) {
  if (scene === "all-down" || (scene === "one-down" && name === "b")) return null;
  const titles = {
    a: ["Parker Falls council votes to keep the pool open through October", "Library story hour moves to Saturday mornings", "Road crews finish the Elm Street resurfacing early",
      "Farmers market adds a second weekend & extended hours", "High school band heads to the state finals", "Water main repair on Birch Lane: what to know"],
    b: ["Parker County fair draws record crowds", "New bakery on Main Street opens Friday", "Volunteers needed for the river clean-up day",
      "Bus route 4 changes start next week", "Cold snap expected: Parker Falls forecast for the weekend"],
    c: ["Parker Falls wins the regional chili cook-off", "Fire station open house this Sunday"], d: ["Elm Street school wins statewide reading award"],
    e: ["Parker Valley Gazette: letters to the editor"], f: ["County sheriff reminds drivers to slow down near schools"]
  }[name] || [];
  const long = (i) => `${titles[i % titles.length] || "Parker Falls news"} ${scene === "real-size" ? "as neighbours, shop owners and the volunteer committee all weigh in on what the change means for families across the whole county this winter" : ""}`.trim();
  const n = scene === "empty" ? 0 : scene === "real-size" ? 30 : titles.length;
  const items = Array.from({ length: n }, (_, i) => ({ title: scene === "real-size" ? `${long(i)} (${i + 1})` : titles[i], at: now - (name.charCodeAt(0) - 96) * 7 * 60000 - i * (scene === "real-size" ? 41 : 83) * 60000 }));
  if (name === "b") {
    return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Parker County Courier</title>${items.map((x) => `<entry><title>${x.title.replace(/&/g, "&amp;")}</title><link rel="alternate" href="http://news.example.invalid/${x.at}"/><updated>${new Date(x.at).toISOString()}</updated></entry>`).join("")}</feed>`;
  }
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${{ a: "Parker Falls Gazette", c: "Parker Falls Radio", d: "Elm Street School News", e: "Valley Gazette", f: "County Updates" }[name] || "Feed"}</title>${items.map((x) => `<item><title><![CDATA[${x.title}]]></title><link>http://news.example.invalid/${x.at}</link><pubDate>${new Date(x.at).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
}
// SCORES_SCENE fakes ESPN's scoreboards for the Ticker: "ok" (a Nuggets game on,
// a final, games to come) or "down" (ESPN unreachable).
function fakeScoreboard(scene = "ok") {
  const T = (abbr, name, color, score, winner) => ({ team: { abbreviation: abbr, shortDisplayName: name, color }, score: String(score), winner });
  const ev = (id, mins, state, detail, home, away, tv) => ({ id, date: new Date(Date.now() + mins * 60e3).toISOString(),
    status: { type: { state, shortDetail: detail } }, competitions: [{ competitors: [{ homeAway: "home", ...home }, { homeAway: "away", ...away }], broadcasts: tv ? [{ names: [tv] }] : [] }] });
  const boards = {
    "basketball/nba": [
      ev("1", -70, "in", "3rd 4:12", T("DEN", "Nuggets", "0e2240", 78, false), T("MIN", "Timberwolves", "266092", 71, false), "Altitude"),
      ev("2", -60, "in", "Half", T("LAL", "Lakers", "552583", 55, false), T("BOS", "Celtics", "007a33", 58, false), "ABC"),
      ev("3", -300, "post", "Final", T("MIA", "Heat", "98002e", 101, false), T("NY", "Knicks", "1d428a", 108, true), "ESPN"),
      ev("4", 120, "pre", "", T("POR", "Trail Blazers", "e03a3e", 0, false), T("ATL", "Hawks", "c8102e", 0, false), "NBA TV")],
    "football/nfl": [
      ev("5", 1500, "pre", "", T("KC", "Chiefs", "e31837", 0, false), T("SF", "49ers", "aa0000", 0, false), "FOX"),
      ev("6", -900, "post", "Final", T("NE", "Patriots", "002a5c", 9, false), T("MIN", "Vikings", "4f2683", 10, true), "Prime Video")]
  };
  return async (url) => {
    if (scene === "down") throw new TypeError("fetch failed");
    const k = Object.keys(boards).find((b) => url.includes(b));
    return new Response(JSON.stringify({ events: k ? boards[k] : [] }));
  };
}

// VIDEO_SCENE fakes YouTube for Live TV and Video clips (no internet needed):
// ok (default: some channels live, every channel has recent videos and a Short),
// none-live, all-down (YouTube doesn't answer). Topic headline feeds answer with
// the Parker Falls Gazette. Video ids are made from the channel id.
const TINY_JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAASACADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDDooor2TzQooooAKKKKACiiigD/9k=", "base64");
function fakeYouTube(scene = "ok") {
  const vid = (cid, n) => cid.slice(2, 11) + "v" + n;
  // Live: the first channel of each topic, alternating, so switching has somewhere to go.
  const liveNow = (cid) => scene === "ok" && cid.charCodeAt(5) % 2 === 1;
  return async (url) => {
    const u = String(url);
    if (scene === "all-down" && /youtube\.com|ytimg/.test(u)) return new Response("busy", { status: 503 });
    let m;
    if ((m = /youtube\.com\/channel\/(UC[\w-]{22})\/live$/.exec(u))) {
      const html = liveNow(m[1])
        ? `<html><head><link rel="canonical" href="https://www.youtube.com/watch?v=${vid(m[1], 0)}"><meta name="title" content="LIVE: Parker Falls channel ${m[1].slice(2, 6)}"></head><body>{"isLive":true}</body></html>`
        : `<html><head><link rel="canonical" href="https://www.youtube.com/channel/${m[1]}"></head><body></body></html>`;
      return new Response(html, { status: 200 });
    }
    if ((m = /feeds\/videos\.xml\?channel_id=(UC[\w-]{22})$/.exec(u))) {
      const now = Date.now(), cid = m[1];
      const entries = [1, 2, 3, 4].map((n) => `<entry><yt:videoId>${vid(cid, n)}</yt:videoId><title>Parker Falls video ${n} from ${cid.slice(2, 6)}: the long title of a clip that goes on and on</title><link rel="alternate" href="https://www.youtube.com/${n === 2 ? "shorts/" : "watch?v="}${vid(cid, n)}"/><published>${new Date(now - (n * 97 + cid.charCodeAt(4)) * 60000).toISOString()}</published></entry>`).join("");
      return new Response(`<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><title>Channel ${cid.slice(2, 6)}</title>${entries}</feed>`, { status: 200 });
    }
    if (/i\.ytimg\.com/.test(u)) return new Response(TINY_JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
    return new Response(newsFeed("a", "ok"), { status: 200 });
  };
}
const haRest = http.createServer((req, res) => {
  let nf = /^\/dev\/feed\/([a-f])\.xml$/.exec(req.url);
  if (nf) {
    const xml = newsFeed(nf[1], process.env.NEWS_SCENE || "ok");
    if (xml === null) { res.writeHead(500); return res.end("down"); }
    res.writeHead(200, { "Content-Type": "application/rss+xml" }); return res.end(xml);
  }
  if (req.url === "/dev/calls") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(calls)); }
  if (req.method === "POST" && req.url === "/dev/clock") {
    let body = "";
    req.on("data", (b) => { body += b; });
    return req.on("end", () => {
      const at = JSON.parse(body || "{}").at;
      clockOffset = at ? Date.parse(at) - realNow() : 0;
      res.writeHead(204); res.end();
    });
  }
  // POST /dev/state {"entity_id": {"state": "on", "attributes": {...}}}: change fake HA states (smoke scripts).
  if (req.method === "POST" && req.url === "/dev/state") {
    let body = "";
    req.on("data", (b) => { body += b; });
    return req.on("end", () => {
      const changes = JSON.parse(body || "{}"), now = new Date().toISOString();
      for (const [id, c] of Object.entries(changes)) states[id] = { ...(states[id] || { attributes: {} }), ...c, last_changed: c.last_changed || now };
      bus.emit("change", Object.keys(changes));
      res.writeHead(204); res.end();
    });
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(Object.entries(states).map(([entity_id, s]) => ({ entity_id, ...s }))));
}).listen(0, "127.0.0.1");

// Fake live song for the Music visualizer (VIZ_SCENE=play|mono|idle|down):
// a made-up 120 bpm pattern, sent two seconds ahead like a real feed.
function fakeMusicFeed(scene) {
  const { EventEmitter } = require("node:events");
  const bus = new EventEmitter();
  let timer = null, upTo = 0, frames = [], hits = [];
  const t0 = Date.now(), none = { primary: null, accent: null, light: null, dark: null };
  const state = scene === "down" ? { ok: false, playing: false, track: null, colors: none } : scene === "idle" ? { ok: true, playing: false, track: null, colors: none }
    : { ok: true, playing: true, track: { title: scene === "mono" ? "A Much Longer Song Title That Does Not Fit On One Line Of A Small Screen (Live)" : "Paper Lanterns", artist: "The Parkers", album: "Porch Songs", art: "a".repeat(24), at: t0, startedAt: t0 - 60000, duration: 200000, moving: true },
      colors: scene === "mono" ? { primary: [15, 15, 15], accent: [240, 246, 240], light: [240, 246, 240], dark: [15, 15, 15] } : { primary: [214, 92, 40], accent: [60, 160, 210], light: [250, 230, 200], dark: [30, 20, 15] } };
  function fill() {
    const f = [], h = [], end = Date.now() + 2000;
    for (upTo = upTo || Date.now(); upTo < end; upTo += 33) {
      const beat = ((upTo - t0) % 500) / 500, thump = Math.exp(-beat * 5);
      f.push([upTo, Math.round(120 + 90 * thump), Array.from({ length: 24 }, (_, i) => Math.round(Math.max(0, 60 + (i < 5 ? 150 * thump : 90 * Math.abs(Math.sin(upTo / 300 + i * 1.3))) - i * 1.5)))]);
      if (beat * 500 < 33) h.push([upTo, 220, 1]);
    }
    const now = Date.now();
    frames = frames.concat(f).filter((x) => x[0] > now - 300); hits = hits.concat(h).filter((x) => x[0] > now);
    bus.emit("message", { frames: f, hits: h });
  }
  return {
    on: (e, fn) => bus.on(e, fn), snapshot: () => ({ state, frames, hits }),
    start() { if (state.playing) timer = setInterval(fill, 100); }, stop() { clearInterval(timer); },
    // "play": an orange jacket on a grey scene. "mono": a silver ring on black.
    art: async () => new Response(scene === "mono"
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#060505"/><circle cx="150" cy="150" r="70" fill="none" stroke="#b6b0b0" stroke-width="30"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#7b828a"/><rect y="220" width="300" height="80" fill="#3c4044"/><rect x="110" y="90" width="90" height="150" fill="#d8501c"/></svg>', { headers: { "Content-Type": "image/svg+xml" } })
  };
}

// Fake music library for the Music player (MUSIC_SCENE=ok|down|norequests):
// songs by made-up bands, square colour covers, a 4-second tone as the audio,
// and requests that go searching -> downloading -> ready in about 6 seconds.
function fakeMusic(scene) {
  const COL = ["#8e6bff", "#ff7eb6", "#43a047", "#ffb257", "#1e88e5", "#e57373"];
  const song = (i, title, artist, album) => ({ id: `s${i}`, title, artist, album, secs: 150 + i * 7, cover: `c${i % COL.length}` });
  const lib = [
    song(1, "Golden Hour Bike Ride", "The Parker Band", "Sunny Days"), song(2, "Backyard Fireflies", "The Parker Band", "Sunny Days"),
    song(3, "Pancake Saturday", "Maple Street Kids", "Weekend Stuff"), song(4, "Glow in the Dark Stars (Extended Sleepover Mix)", "Night Owls of the Very Long Band Name", "Bedtime"),
    song(5, "Cannonball", "Maple Street Kids", "Weekend Stuff"), song(6, "Paper Airplanes", "The Parker Band", "Sunny Days")
  ];
  const albums = [["a1", "Sunny Days", "The Parker Band", "c0"], ["a2", "Weekend Stuff", "Maple Street Kids", "c2"], ["a3", "Bedtime", "Night Owls of the Very Long Band Name", "c4"]]
    .map(([id, name, artist, cover]) => ({ id, name, artist, cover, count: lib.filter((x) => x.album === name).length }));
  const reqs = [];
  const wav = (() => {
    const rate = 8000, n = rate * 4, b = Buffer.alloc(44 + n * 2);
    b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 6000), 44 + i * 2);
    return b;
  })();
  const down = () => { if (scene === "down") throw Object.assign(new Error("Can't reach the music library"), { status: 502 }); };
  const pub = (r) => ({ ...r });
  return {
    configured: () => true, canRequest: () => scene !== "norequests", start() { return this; }, stop() {},
    async home() { down(); return { playlists: [{ id: "p1", name: "Car songs", count: 4, cover: "c1" }, { id: "p2", name: "Dance party", count: 3, cover: "c3" }], newest: albums, requests: reqs.slice().reverse().map(pub), canRequest: scene !== "norequests" }; },
    async search(q) { down(); q = q.toLowerCase(); return { songs: lib.filter((x) => (x.title + x.artist).toLowerCase().includes(q)), albums: albums.filter((a) => a.name.toLowerCase().includes(q)) }; },
    async albumSongs(id) { const a = albums.find((x) => x.id === id) || albums[0]; return { name: a.name, artist: a.artist, songs: lib.filter((x) => x.album === a.name) }; },
    async playlistSongs(id) { return { name: id === "p1" ? "Car songs" : "Dance party", songs: lib.slice(0, id === "p1" ? 4 : 3) }; },
    async cover(id) { const c = COL[Number(String(id).slice(1)) % COL.length] || COL[0]; return { type: "image/svg+xml", body: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${c}"/><circle cx="5" cy="5" r="2.5" fill="#ffffff" fill-opacity="0.35"/></svg>`) }; },
    stream(id, req, res) { res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length, "Accept-Ranges": "none" }); res.end(wav); },
    async find(q) { return { tracks: [["Rainbow Roller Skates", "Maple Street Kids", "Summer Jams", "2026"], ["Rainbow Road Trip", "The Parker Band", "", "2025"]]
      .map(([title, artist, album, year], i) => ({ key: Buffer.from(JSON.stringify({ id: `mb${i}`, title, artist })).toString("base64url"), title, artist, album, year })) }; },
    async request(key, { screen } = {}) {
      const t = JSON.parse(Buffer.from(key, "base64url").toString("utf8"));
      const r = { id: `r${reqs.length + 1}`, at: Date.now(), title: t.title, artist: t.artist, status: "searching", note: "", songId: null, cover: null, art: null, percent: null, screen };
      reqs.push(r);
      setTimeout(() => { r.status = "waiting"; }, 2000);
      setTimeout(() => { r.status = "downloading"; r.percent = 40; }, 3500);
      setTimeout(() => { r.status = "adding"; r.percent = null; }, 5000);
      setTimeout(() => { r.status = "ready"; r.songId = "s9"; r.cover = "c5"; lib.push({ id: "s9", title: t.title, artist: t.artist, album: "Summer Jams", secs: 170, cover: "c5" }); }, 6000);
      return pub(r);
    },
    requests: () => reqs.slice().reverse().map(pub)
  };
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvs-dev-"));
fs.writeFileSync(path.join(dir, "ha_token"), "fake");
fs.writeFileSync(path.join(dir, "agent_token"), "dev-agent-token");
fs.writeFileSync(path.join(dir, "setup_code"), "dev-setup");
haRest.on("listening", async () => {
  const env = process.env, demoFrigate = demo ? await demo.frigateUrl : "";
  const photoSource = env.IMMICH_URL ? null : demo && demo.immich ? demo.immich : immich; // a real Immich wins
  const frame = demo && demo.cameraFrame ? demo.cameraFrame : async () => immich.preview(photos[2].id);
  const app = createApp({
    DATA_DIR: env.DATA_DIR || dir, COOKIE_SECURE: env.COOKIE_SECURE || "0", MQTT_URL: "mqtt://fake", FRIGATE_URL: env.FRIGATE_URL || demoFrigate, PROMETHEUS_URL: env.PROMETHEUS_URL || "",
    LAB_STORAGE_METRIC: env.LAB_STORAGE_METRIC || "", LAB_HOST_PATTERN: env.LAB_HOST_PATTERN || "", TZ: env.TZ, PHOTOS_DIR: env.PHOTOS_DIR || "",
    // The rest of the lab settings pass through, so a real-Prometheus preview matches the live install.
    ...Object.fromEntries(Object.entries(env).filter(([k]) => /^LAB_(FIREWALL|POOL|UPS|BACKUP)_/.test(k))),
    ...(photoSource ? {} : { IMMICH_URL: env.IMMICH_URL, IMMICH_KEY_FILE: env.IMMICH_KEY_FILE }),
    HA_URL: `http://127.0.0.1:${haRest.address().port}`, HA_TOKEN_FILE: path.join(dir, "ha_token"),
    AGENT_TOKEN_FILE: env.AGENT_TOKEN_FILE || path.join(dir, "agent_token"), SETUP_CODE_FILE: env.SETUP_CODE_FILE || path.join(dir, "setup_code")
  }, { ...(env.STATION_SCENE !== "missing" && (env.STATION_SCENE || env.FIREWALL_STATE) ? { lab: { configured: () => true, refresh: async () => env.STATION_SCENE ? stationFixture(env.STATION_SCENE) : terrariumFixture(env.FIREWALL_STATE, env.TERRARIUM_SCENE || "calm") } } : {}), ...(photoSource ? { immich: photoSource } : {}), ...(env.MUSIC_SCENE ? { music: fakeMusic(env.MUSIC_SCENE) } : {}), ...(env.VIZ_SCENE ? { musicFeed: fakeMusicFeed(env.VIZ_SCENE) } : {}), hass, mqtt, ...(env.SCORES_SCENE ? { scores: createScores({ fetchImpl: fakeScoreboard(env.SCORES_SCENE) }) } : {}), ...(env.VIDEO_SCENE ? (() => { const f = fakeYouTube(env.VIDEO_SCENE); return { news: createNews({ fetchImpl: f }), live: createLive({ fetchImpl: f }), thumbFetch: f }; })() : {}), ...(env.FRIGATE_URL ? {} : { overlays: { start() { return this; }, stop() {}, listCameras: async () => (demo ? demo.cameras : ["front_entry", "driveway"]).map((name) => ({ name, zones: name === "driveway" ? ["property"] : [] })), latestFrame: frame } }) }).start();
  const dp = Number(process.env.DISPLAY_PORT || 3296), ap = Number(process.env.ADMIN_PORT || 3297);
  const host = process.env.DEMO_HOST || "127.0.0.1";
  http.createServer(app.displayHandler).listen(dp, host);
  http.createServer(app.adminHandler).listen(ap, host, () => console.log(`display http://${host}:${dp}  studio http://${host}:${ap}  album ${ALBUM}  data ${dir}  calls http://127.0.0.1:${haRest.address().port}/dev/calls`));
});

}
