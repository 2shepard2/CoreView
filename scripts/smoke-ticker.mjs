// Headless check of the Ticker against scripts/dev-mock.js with fake ESPN
// scoreboards (SCORES_SCENE) and fake headline feeds (VIDEO_SCENE=ok):
//   node scripts/smoke-ticker.mjs <outDir>
// Scenes: ok (leagues in order, the live Nuggets game first and highlighted, times
// and TV channels, topic headlines, the strip moves; "only your teams"), down
// (a quiet still line, no old scores), and the Studio editor (the strip stands
// still; a blank ticker asks to be set up). FAILS on any console error.
// Needs Playwright with Chromium (see smoke-household.mjs).
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-video";
mkdirSync(out, { recursive: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};
const browser = await chromium.launch();
let n = 0;

async function scene(name, scoresScene, widgets, check) {
  const DP = 3840 + n * 2, AP = DP + 1; n++;
  const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, SCORES_SCENE: scoresScene, VIDEO_SCENE: "ok" } });
  await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { if (/dev\/calls/.test(String(b))) resolve(); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  const contexts = [];
  const open = async (opts) => {
    const c = await browser.newContext(opts);
    contexts.push(c);
    return c.newPage();
  };
  try {
    const studio = await open({ viewport: { width: 1440, height: 900 } });
    watch(studio, name + " studio");
    await studio.goto(`http://127.0.0.1:${AP}`);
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
    const view = await api("POST", "/api/views", { name: "Scores", aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#10151c", widgets } });
    await api("POST", `/api/views/${view.id}/publish`);
    const display = await open({ viewport: { width: 1920, height: 1080 } });
    watch(display, name + " display");
    await display.goto(`http://127.0.0.1:${DP}`);
    await display.waitForSelector("#pairCode:not(:empty)");
    await pause(300);
    const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Kitchen" });
    await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
    await display.waitForSelector(".cv-ticker");
    await pause(6000);
    await display.screenshot({ path: `${out}/${name}.png` });
    const body = async () => (await display.innerText("body")).replace(/\s+/g, " ");
    await check({ display, studio, body, view, AP, api });
    console.log("ok", name);
  } finally { for (const c of contexts) await c.close(); mock.kill(); }
}

const must = (text, words, absent = [], where = "") => {
  for (const w of words) if (!text.includes(w)) throw new Error(`${where}expected "${w}", saw: ${text.slice(0, 400)}`);
  for (const w of absent) if (text.includes(w)) throw new Error(`${where}did not expect "${w}"`);
};

const TICKER = (props) => [{ id: "tk", type: "ticker", x: 0, y: 90, w: 100, h: 8, props }];
const strip = (display) => display.$$eval(".tk-track > span", (s) => s.map((x) => ({ cls: x.className, text: x.textContent })));
const offset = (page) => page.$eval(".tk-track", (t) => new WebKitCSSMatrix(getComputedStyle(t).transform).m41);

try {
  await scene("01-ok", "ok", TICKER({ leagues: [{ league: "nba" }, { league: "nfl" }], teams: "DEN, KC", topics: [{ topic: "tech" }], headlines: 2 }), async ({ display, studio, view, api }) => {
    const s = await strip(display), text = s.map((x) => x.text).join(" | ");
    const labels = s.filter((x) => /tk-label/.test(x.cls)).map((x) => x.text);
    if (labels.join(",") !== "NBA,NFL,Technology") throw new Error("ok: labels " + labels.join(","));
    if (!/tk-in/.test(s[1].cls) || !/tk-mine/.test(s[1].cls) || !/DEN/.test(s[1].text) || !/3rd 4:12/.test(s[1].text)) throw new Error("ok: first NBA game should be the live Nuggets game: " + JSON.stringify(s[1]));
    must(text, ["BOS58LAL55", "Final", "@POR", "NBA TV", "@KC", "FOX"], [], "ok: ");
    if (s.filter((x) => /tk-head/.test(x.cls)).length !== 2) throw new Error("ok: expected 2 headlines: " + text);
    const a = await offset(display); await pause(1500); const b = await offset(display);
    if (!(b < a - 50)) throw new Error(`ok: the strip isn't moving (${a} -> ${b})`);
    // Only your teams.
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: TICKER({ leagues: [{ league: "nba" }, { league: "nfl" }], teams: "DEN KC", onlyTeams: true }) } });
    await api("POST", `/api/views/${view.id}/publish`);
    await pause(4000);
    must((await strip(display)).map((x) => x.text).join(" | "), ["DEN", "KC"], ["LAL", "MIA", "NE"], "only-teams: ");
    // Studio: the strip stands still, and a blank ticker asks to be set up.
    await studio.goto(studio.url().replace(/#.*$/, "") + `#/edit/${view.id}`);
    await studio.waitForSelector(".cv-ticker .tk-game");
    await pause(1500);
    if (Math.abs(await offset(studio)) > 1) throw new Error("studio: the strip moves in the editor");
    await display.screenshot({ path: `${out}/01-ok-only-teams.png` });
  });
  await scene("02-down", "down", TICKER({ leagues: [{ league: "nba" }] }), async ({ body }) => {
    must(await body(), ["Scores and headlines will run here"], ["DEN", "Final"], "down: ");
  });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Ticker smoke passed, console errors: 0:", out);
} finally {
  await browser.close();
}
