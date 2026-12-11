// Headless check of the timer pop-up with a Google speaker's voice timers:
//   node scripts/smoke-timers.mjs <outDir>
// Pairs a display, turns on its timer pop-up for a fake Google speaker sensor
// (the community Google Home integration's shape), then walks: three timers
// (one named "pasta"), one cancelled, one ringing, all stopped (sensor
// "unavailable" with an empty list, which must clear the cards, not error).
// Screenshots each step and checks the words on screen. Fails on console errors.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-timers";
mkdirSync(out, { recursive: true });
const DP = 3696, AP = 3697, STUDIO = `http://127.0.0.1:${AP}`, DISPLAY = `http://127.0.0.1:${DP}`;
const G = "sensor.kitchen_speaker_timers";
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
const haUrl = await new Promise((resolve, reject) => {
  mock.stdout.on("data", (b) => { const m = /calls (\S+)\/dev\/calls/.exec(String(b)); if (m) resolve(m[1]); });
  mock.on("exit", () => reject(new Error("mock exited")));
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};
const t0 = Date.now();
const timer = (id, minutes, status = "set", label = null) => ({ timer_id: `timer/${id}`, fire_time: Math.round((t0 + minutes * 60000) / 1000),
  local_time: "", local_time_iso: "", duration: `0:${String(minutes).padStart(2, "0")}:00`, remaining: null, status, label });
const speaker = (list) => fetch(`${haUrl}/dev/state`, { method: "POST", body: JSON.stringify({ [G]: {
  state: list.length ? new Date(list[0].fire_time * 1000).toISOString() : "unavailable",
  attributes: { friendly_name: "Kitchen speaker Timers", device_class: "timestamp", next_timer_status: list.length ? list[0].status : "none", timers: list } } }) });

const browser = await chromium.launch();
try {
  const studio = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  watch(studio, "studio");
  await studio.goto(STUDIO);
  await studio.fill("input[name=code]", "dev-setup");
  await studio.fill("input[name=username]", "admin");
  await studio.fill("input[name=password]", "dev-password-1");
  await studio.click("button[type=submit]");
  await studio.waitForSelector("text=Screens");
  const api = (method, url, body) => studio.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: b ? JSON.stringify(b) : undefined });
    const j = r.status === 204 ? {} : await r.json();
    if (!r.ok) throw new Error(j.error || r.status);
    return j;
  }, [method, url, body]);
  await speaker([]);
  const view = await api("POST", "/api/views", { name: "Kitchen", aspect: { w: 1920, h: 1080 } });
  await api("POST", `/api/views/${view.id}/publish`);

  const display = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  watch(display, "display");
  await display.goto(DISPLAY);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const code = (await display.textContent("#pairCode")).trim();
  const paired = await api("POST", "/api/pair", { code, name: "Kitchen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id, timer: { enabled: true, entities: [G], doneSeconds: 60 } });
  await pause(2500);

  const steps = [
    ["01-three-timers", [timer("c", 10, "set", "pasta"), timer("a", 3), timer("b", 5)], ["Pasta", "3 min timer", "5 min timer"], []],
    ["02-one-cancelled", [timer("c", 10, "set", "pasta"), timer("b", 5)], ["Pasta", "5 min timer"], ["3 min timer"]],
    ["03-ringing", [timer("c", 10, "set", "pasta"), timer("b", 5, "ringing")], ["Pasta", "Done!"], []],
    ["04-all-stopped", [], [], ["Pasta", "Done!", "min timer"]]
  ];
  for (const [name, list, want, gone] of steps) {
    await speaker(list);
    await pause(2000);
    await display.screenshot({ path: `${out}/${name}.png` });
    const body = (await display.innerText("body")).toLowerCase();
    for (const w of want) if (!body.includes(w.toLowerCase())) throw new Error(`${name}: expected "${w}" on screen, saw: ${body.replace(/\s+/g, " ").slice(0, 200)}`);
    for (const w of gone) if (body.includes(w.toLowerCase())) throw new Error(`${name}: "${w}" should be gone, saw: ${body.replace(/\s+/g, " ").slice(0, 200)}`);
    console.log("ok", name);
  }
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Timers smoke passed:", out);
} finally {
  await browser.close();
  mock.kill();
}
