// Headless check of the Daybreak widget against scripts/dev-mock.js:
//   node scripts/smoke-daybreak.mjs <outDir>
// Builds a landscape view with one full-screen Daybreak, pairs a display,
// then moves the mock's clock (POST /dev/clock) through a day at the demo
// home (zone.home, a Denver city-centre point, TZ America/Denver): midday,
// just after sunrise, sunset, dusk, midnight, before dawn. Then weather
// missing, home location missing, every landscape by day and night, and two
// other landscape screen shapes. Checks the words that must be on screen and
// fails on console errors (CSP violations). Needs Playwright with Chromium.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-daybreak";
mkdirSync(out, { recursive: true });
const DP = 3506, AP = 3507, STUDIO = `http://127.0.0.1:${AP}`, DISPLAY = `http://127.0.0.1:${DP}`;
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))],
  { env: { ...process.env, TZ: "America/Denver", DISPLAY_PORT: DP, ADMIN_PORT: AP } });
const haUrl = await new Promise((resolve, reject) => {
  mock.stdout.on("data", (b) => { const m = /calls (\S+)\/dev\/calls/.exec(String(b)); if (m) resolve(m[1]); });
  mock.on("exit", () => reject(new Error("mock exited")));
});
const post = (p, body) => fetch(`${haUrl}${p}`, { method: "POST", body: JSON.stringify(body) });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};

// Denver, 2026-11-17: sunrise about 6:43 AM, sunset about 4:42 PM (MST, UTC-7).
const times = [
  ["01-midday", "2026-11-17T19:10:00Z", ["SUNRISE", "SUNSET", "95°", "SUNNY"]],
  ["02-after-sunrise", "2026-11-17T14:05:00Z", ["SUNRISE", "SUNSET"]],
  ["03-sunset", "2026-11-17T23:38:00Z", ["SUNSET"]],
  ["04-dusk", "2026-11-18T00:10:00Z", ["SUNRISE"]],
  ["05-midnight", "2026-11-18T07:00:00Z", ["SUNRISE"]],
  ["06-before-dawn", "2026-11-18T13:15:00Z", ["SUNRISE"]]
];
const MOON = /(NEW|FULL) MOON|CRESCENT|GIBBOUS|QUARTER/;
const props = { entity: "weather.forecast_home", scene: "desert", showConditions: true, size: 1 };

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
  const view = await api("POST", "/api/views", { name: "Daybreak", aspect: { w: 1920, h: 1080 } });
  const publish = async (p) => {
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#182438", widgets: [
      { id: "sky", type: "daybreak", x: 0, y: 0, w: 100, h: 100, props: p }
    ] } });
    await api("POST", `/api/views/${view.id}/publish`);
  };
  await publish(props);
  // Holiday decorations follow the (fake) date; keep them out of these shots.
  await api("PUT", "/api/seasonal", { mode: "off" });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const display = await ctx.newPage();
  watch(display, "display");
  await display.goto(DISPLAY);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const code = (await display.textContent("#pairCode")).trim();
  const paired = await api("POST", "/api/pair", { code, name: "Daybreak screen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  await display.waitForSelector(".db-svg");

  // The screen takes the server's clock when it loads, so reload after each move.
  const at = async (iso) => { await post("/dev/clock", { at: iso }); await display.reload(); await display.waitForSelector(".db-svg"); await pause(1200); };
  const words = () => display.textContent(".db-root");
  const check = async (name, want) => {
    await display.screenshot({ path: `${out}/${name}.png` });
    const text = await words();
    for (const w of want) if (!(w instanceof RegExp ? w.test(text) : text.includes(w))) throw new Error(`${name}: expected ${w} on screen, saw: ${text}`);
    console.log("ok", name, "|", text.replace(/\s+/g, " ").trim());
  };

  for (const [name, iso, want] of times) {
    await at(iso);
    const night = name === "04-dusk" || name === "05-midnight" || name === "06-before-dawn";
    await check(name, night ? [...want, MOON] : want);
    const hasMoon = await display.$$eval(".db-svg path[fill='#fff0cd']", (n) => n.length);
    if (night !== (hasMoon > 0)) throw new Error(`${name}: moon ${hasMoon ? "shown by day" : "missing at night"}`);
  }

  // Weather entity gone quiet: a dash and a plain sentence, never the old number.
  await at("2026-11-17T19:10:00Z");
  await post("/dev/state", { "weather.forecast_home": { state: "unavailable", attributes: {} } });
  await pause(1500);
  await check("07-weather-missing", ["—", "CAN'T REACH WEATHER"]);
  if ((await words()).includes("95°")) throw new Error("07: stale temperature still shown");
  await post("/dev/state", { "weather.forecast_home": { state: "sunny", attributes: { friendly_name: "Forecast Home", temperature: 95, temperature_unit: "°F" } } });

  // No home location: no sun or moon, and it says so.
  await post("/dev/state", { "zone.home": { state: "0", attributes: { friendly_name: "Home" } } });
  await pause(1500);
  await check("08-no-home-location", ["WAITING FOR HOME LOCATION"]);
  if (await display.$("circle[r='38']")) throw new Error("08: sun drawn without a location");
  await post("/dev/state", { "zone.home": { state: "0", attributes: { friendly_name: "Home", latitude: 39.7392, longitude: -104.9903, radius: 100 } } });
  await pause(1000);

  // Every landscape, by day and by night.
  for (const scene of ["desert", "tide", "pines", "mesa", "dunes", "marsh", "glacier", "canyon"]) {
    await publish({ ...props, scene });
    for (const [when, iso] of [["day", "2026-11-17T18:00:00Z"], ["night", "2026-11-18T05:30:00Z"]]) {
      await at(iso);
      await check(`10-${scene}-${when}`, [when === "day" ? "SUNSET" : "SUNRISE"]);
    }
  }

  // Other landscape screens: a 16:10 tablet and a small 1024x600 frame.
  await publish(props);
  await at("2026-11-17T19:10:00Z");
  for (const [w, h] of [[1280, 800], [1024, 600]]) {
    await display.setViewportSize({ width: w, height: h });
    await pause(1500);
    await check(`11-shape-${w}x${h}`, ["SUNRISE", "SUNSET"]);
  }

  // Studio's editor preview.
  await studio.goto(`${STUDIO}/#/views/${view.id}`);
  await pause(2500);
  await studio.screenshot({ path: `${out}/12-studio-editor.png` });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Daybreak smoke passed:", out);
} finally {
  await browser.close();
  mock.kill();
}
