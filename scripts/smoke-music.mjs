// Headless check of the Music player against scripts/dev-mock.js:
//   PLAYWRIGHT=/path/to/playwright/index.mjs node scripts/smoke-music.mjs <outDir>
// On a 1280x800 frame: a full-screen player and a small one beside other
// widgets. Taps an album (it plays), searches, asks for a song and waits for
// "Your song is ready", then starts the mock with the library down and checks
// it says so. Screenshots each scene; fails on console errors.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-music";
mkdirSync(out, { recursive: true });
const DP = 3596, AP = 3597, STUDIO = `http://127.0.0.1:${AP}`, DISPLAY = `http://127.0.0.1:${DP}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") { errors.push(`${name}: ${m.text()}`); if (process.env.SMOKE_DEBUG) console.log("  console error", name, m.text(), m.location().url); } });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};
async function startMock(scene) {
  const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, MUSIC_SCENE: scene } });
  if (process.env.SMOKE_DEBUG) { mock.stderr.on("data", (b) => console.log("  mock(" + scene + ") stderr:", String(b).slice(0, 300))); mock.on("exit", (c) => console.log("  mock(" + scene + ") exit", c)); }
  await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { if (/calls (\S+)\/dev\/calls/.test(String(b))) resolve(); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  return mock;
}
const expect = async (page, name, words) => {
  const body = await page.innerText("body");
  for (const w of words) if (!body.toLowerCase().includes(w.toLowerCase())) throw new Error(`${name}: expected "${w}" on screen, saw: ${body.replace(/\s+/g, " ").slice(0, 300)}`);
  console.log("ok", name);
};

// Sign in to Studio, publish a view, pair a display at 1280x800. Returns pages.
async function setup(browser, widgets) {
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
  const view = await api("POST", "/api/views", { name: "Kid's room", aspect: { w: 1280, h: 800 } });
  const publish = async (ws) => {
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#101219", widgets: ws } });
    await api("POST", `/api/views/${view.id}/publish`);
  };
  await publish(widgets);
  const display = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  watch(display, "display");
  await display.goto(DISPLAY);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const code = (await display.textContent("#pairCode")).trim();
  const paired = await api("POST", "/api/pair", { code, name: "Kid's frame" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  await display.waitForSelector(".mu-root");
  await pause(1500);
  return { studio, display, view, publish, api };
}

const full = { id: "music", type: "music", x: 0, y: 0, w: 100, h: 100, props: { title: "Music", size: 3.2 } };
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
let mock = await startMock("ok");
try {
  const { studio, display, view, publish, api } = await setup(browser, [full]);
  await display.screenshot({ path: `${out}/01-home.png` });
  await expect(display, "01-home", ["Pick something to play", "Playlists", "New in the library", "Car songs", "Sunny Days"]);

  await display.click(".mu-tile >> text=Sunny Days");
  await display.waitForSelector(".mu-rowtitle >> text=Golden Hour Bike Ride");
  await display.click(".mu-row >> text=Golden Hour Bike Ride");
  await display.waitForFunction(() => { const a = document.querySelector(".mu-root audio, audio"); return a && !a.paused && a.currentTime > 0.3; }, null, { timeout: 8000 });
  await pause(700);
  await display.screenshot({ path: `${out}/02-playing.png` });
  await expect(display, "02-playing", ["Golden Hour Bike Ride", "The Parker Band"]);
  await display.click(".mu-big");
  await display.waitForFunction(() => document.querySelector("audio").paused);
  await display.click(".mu-btn >> nth=2"); // next
  await display.waitForFunction(() => /s2$/.test(document.querySelector("audio").src));
  console.log("ok 03-pause-next");

  await display.fill(".mu-pane .mu-input >> nth=0", "pancake");
  await display.press(".mu-pane .mu-input >> nth=0", "Enter");
  await display.waitForSelector(".mu-rowtitle >> text=Pancake Saturday");
  await display.screenshot({ path: `${out}/04-search.png` });
  await expect(display, "04-search", ["Pancake Saturday", "Maple Street Kids"]);

  // The on-screen keyboard: the page shrinks while typing. The search box keeps
  // focus and what was typed (a rebuild would close the keyboard).
  await display.click(".mu-tab >> text=Ask for a song");
  await display.click(".mu-pane >> nth=1 >> .mu-input");
  await display.keyboard.type("rain");
  await display.setViewportSize({ width: 1280, height: 390 });
  await pause(800);
  await display.keyboard.type("bow");
  const kb = await display.evaluate(() => {
    const inp = document.querySelectorAll(".mu-input")[1], r = inp.getBoundingClientRect();
    return { focused: document.activeElement && document.activeElement.className, value: inp.value,
      stageW: document.querySelector(".cv-stage, #screen > div").getBoundingClientRect().width, inputBottom: r.bottom, inputTop: r.top };
  });
  await display.screenshot({ path: `${out}/04b-keyboard.png` });
  await display.setViewportSize({ width: 1280, height: 800 });
  await pause(800);
  if (kb.focused !== "mu-input" || kb.value !== "rainbow") throw new Error(`04b: keyboard resize lost the search box: ${JSON.stringify(kb)}`);
  // Full size, not shrunk; the box slid up into view above the keyboard.
  if (kb.stageW < 1200 || kb.inputBottom > 390 || kb.inputTop < 0) throw new Error(`04b: keyboard layout wrong: ${JSON.stringify(kb)}`);
  console.log("ok 04b-keyboard-resize");
  await display.click(".mu-tab >> text=Play");
  await display.click(".mu-tab >> text=Ask for a song");
  await display.fill(".mu-pane >> nth=1 >> .mu-input", "rainbow");
  await display.press(".mu-pane >> nth=1 >> .mu-input", "Enter");
  await display.waitForSelector(".mu-rowtitle >> text=Rainbow Roller Skates");
  await display.click(".mu-row:has-text('Rainbow Roller Skates') .mu-get");
  await display.waitForSelector(".mu-chip >> text=/Looking for it|Waiting in line/");
  await display.screenshot({ path: `${out}/05-asked.png` });
  await expect(display, "05-asked", ["Songs you asked for", "Rainbow Roller Skates"]);
  await display.waitForSelector(".mu-toast >> text=Your song is ready", { timeout: 25000 });
  await display.screenshot({ path: `${out}/06-ready.png` });
  await expect(display, "06-ready", ["Your song is ready", "Ready · Play"]);
  await display.click(".mu-toast .mu-get");
  await display.waitForFunction(() => /s9$/.test(document.querySelector("audio").src));
  console.log("ok 07-play-requested");

  // A smaller player next to other widgets (the size a bedroom view might use).
  await publish([
    { id: "clock", type: "clock", x: 0, y: 0, w: 52, h: 30, props: {} },
    { id: "music", type: "music", x: 54, y: 2, w: 44, h: 50, props: { title: "My music", size: 2.4 } }
  ]);
  await pause(2500);
  await display.screenshot({ path: `${out}/08-small.png` });
  await expect(display, "08-small", ["My music", "Rainbow Roller Skates", "Pancake Saturday"]); // kept playing through the view change

  // Studio's own list of requests.
  const reqs = await api("GET", "/api/music/requests");
  if (!reqs.requests.length || reqs.requests[0].title !== "Rainbow Roller Skates") throw new Error("request not listed in Studio");
  await studio.goto(`${STUDIO}/#/views/${view.id}`);
  await pause(2500);
  await studio.screenshot({ path: `${out}/09-studio-editor.png` });
  console.log("ok 09-studio");
  await studio.goto(`${STUDIO}/#/settings`);
  await studio.waitForSelector(".req-table");
  await studio.screenshot({ path: `${out}/10-studio-requests.png`, fullPage: true });
  console.log("ok 10-studio-requests");
  // Close these pages before the mock stops, so their reconnects aren't errors.
  await display.context().close();
  await studio.context().close();
} finally {
  await new Promise((r) => { mock.once("exit", r); mock.kill(); });
}
// The library is down: say so, never an empty calm player.
mock = await startMock("down");
try {
  const { display } = await setup(browser, [full]);
  await pause(1000);
  await display.screenshot({ path: `${out}/11-library-down.png` });
  await expect(display, "11-library-down", ["Can't reach the music library"]);
  const body = await display.innerText("body");
  if (!/Trying again/.test(body)) throw new Error("11: expected the retry note");
  const real = errors.filter((e) => !/status of 502/.test(e)); // the failed /home call itself
  if (real.length) throw new Error("console errors:\n" + real.join("\n"));
  console.log("Music smoke passed:", out);
} finally {
  await browser.close();
  mock.kill();
}
