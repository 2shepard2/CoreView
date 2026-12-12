// Headless check of Live TV, Video clips and Headlines topics against
// scripts/dev-mock.js with a fake YouTube (VIDEO_SCENE):
//   node scripts/smoke-video.mjs <outDir>
// YouTube's player is replaced by a stand-in page (no internet), which says
// "ended" when the address asks it to, so the clip player's auto-close is
// tested too. Scenes: ok (live channels, clips, topic headlines; switching
// channels; the player isn't reloaded by data refreshes; Shorts left out; tap a
// clip, Close; a clip that ends closes itself), none-live, all-down, and the
// Studio editor (stills, no players). FAILS on any console error.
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

// The stand-in player: shows its video id; told "listening", it reports "ended"
// after a moment when its id ends in "3" (the third clip of a channel).
const PLAYER = `<!doctype html><body style="margin:0;background:#123;color:#fff;font:40px sans-serif"><p id=v></p><script>
var id = location.pathname.split('/').pop(); document.getElementById('v').textContent = 'PLAYER ' + id + location.search;
addEventListener('message', function (e) { if (/listening/.test(e.data) && /3$/.test(id)) setTimeout(function () { parent.postMessage(JSON.stringify({ event: 'onStateChange', info: 0 }), '*'); }, 1500); });
</script></body>`;

async function scene(name, videoScene, check) {
  const DP = 3800 + n * 2, AP = DP + 1; n++;
  const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, VIDEO_SCENE: videoScene } });
  await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { if (/dev\/calls/.test(String(b))) resolve(); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  const contexts = [];
  const open = async (opts) => {
    const c = await browser.newContext(opts);
    contexts.push(c);
    await c.route(/youtube-nocookie\.com\/embed\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: PLAYER }));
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
    const view = await api("POST", "/api/views", { name: "TV", aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#10151c", widgets: [
      { id: "tv", type: "livetv", x: 2, y: 3, w: 60, h: 60, props: { topics: [{ topic: "news" }, { topic: "science" }] } },
      { id: "clips", type: "clips", x: 2, y: 65, w: 96, h: 33, props: { title: "Latest clips", topics: [{ topic: "cooking" }, { topic: "nature" }], count: 8 } },
      { id: "news", type: "news", x: 64, y: 3, w: 34, h: 60, props: { title: "Tech headlines", topics: [{ topic: "tech" }] } }
    ] } });
    await api("POST", `/api/views/${view.id}/publish`);
    const display = await open({ viewport: { width: 1920, height: 1080 } });
    watch(display, name + " display");
    await display.goto(`http://127.0.0.1:${DP}`);
    await display.waitForSelector("#pairCode:not(:empty)");
    await pause(300);
    const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Kitchen" });
    await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
    await display.waitForSelector(".vt-root");
    await pause(videoScene === "all-down" ? 30000 : 5000);
    await display.screenshot({ path: `${out}/${name}.png` });
    const body = async () => (await display.innerText("body")).replace(/\s+/g, " ");
    await check({ display, studio, body, view, AP });
    console.log("ok", name);
  } finally { for (const c of contexts) await c.close(); mock.kill(); }
}

const must = (text, words, absent = [], where = "") => {
  for (const w of words) if (!text.includes(w)) throw new Error(`${where}expected "${w}", saw: ${text.slice(0, 400)}`);
  for (const w of absent) if (text.includes(w)) throw new Error(`${where}did not expect "${w}"`);
};

try {
  await scene("01-ok", "ok", async ({ display, studio, body, view, AP }) => {
    must(await body(), ["Latest clips", "Tech headlines", "Parker Falls Gazette"], ["reach YouTube", "Nothing is live", "video 2 from"], "ok: ");
    // Live TV: a player and channel buttons.
    const chans = await display.$$eval(".vt-chan", (b) => b.map((x) => x.textContent));
    if (chans.length < 2) throw new Error("ok: fewer than 2 live channels: " + chans.join(", "));
    const src1 = await display.getAttribute("iframe.vt-player", "src");
    if (!/youtube-nocookie\.com\/embed\/.{11}\?.*mute=1.*cc_load_policy=1/.test(src1)) throw new Error("ok: player address " + src1);
    // Data refreshes and ticks don't reload the player.
    await display.evaluate(() => { document.querySelector("iframe.vt-player").dataset.mark = "same"; });
    await pause(4000);
    if ((await display.getAttribute("iframe.vt-player", "data-mark")) !== "same") throw new Error("ok: the player was rebuilt");
    // A touch on the picture counts as using the screen (the page can't see it).
    await display.frameLocator("iframe.vt-player").locator("body").click();
    await pause(300);
    if (!(await display.evaluate(() => document.activeElement && document.activeElement.className === "vt-player"))) throw new Error("ok: tapping the picture didn't give it the focus");
    await display.click(".vc-title");
    // Switch channel.
    await display.click(".vt-chan:not(.vt-on)");
    await pause(600);
    const src2 = await display.getAttribute("iframe.vt-player", "src");
    if (src2 === src1) throw new Error("ok: switching channel didn't change the video");
    if (!(await display.$eval(".vt-on", (b) => b.textContent)).length) throw new Error("ok: no channel marked on");
    await display.screenshot({ path: `${out}/01-ok-switched.png` });
    // Clips: thumbnails loaded, tap one, Close.
    const tiles = await display.$$(".vc-tile");
    if (tiles.length < 2) throw new Error("ok: fewer than 2 clip tiles");
    if (!(await display.$eval(".vc-img", (i) => i.complete && i.naturalWidth > 0))) throw new Error("ok: thumbnail didn't load");
    const first = await display.$eval(".vc-tile .vc-head", (h) => h.textContent);
    await display.click(".vc-tile");
    await display.waitForSelector(".vc-over iframe.vc-player");
    await pause(800);
    await display.screenshot({ path: `${out}/01-ok-playing.png` });
    must(await display.innerText(".vc-over"), [first.slice(0, 20), "Close"], [], "ok player: ");
    await display.click(".vc-close");
    await pause(400);
    if (await display.$(".vc-over")) throw new Error("ok: Close didn't close the player");
    // A clip whose player reports "ended" closes by itself.
    const idx = await display.$$eval(".vc-tile .vc-img", (imgs) => imgs.findIndex((i) => /3\.jpg$/.test(i.getAttribute("src"))));
    if (idx < 0) throw new Error("ok: no third clip on screen to test the end of a video");
    await (await display.$$(".vc-tile"))[idx].click();
    await display.waitForSelector(".vc-over");
    await pause(4000);
    if (await display.$(".vc-over")) throw new Error("ok: the player didn't close when the video ended");
    // Studio: stills, never a player.
    await studio.goto(`http://127.0.0.1:${AP}/#/edit/${view.id}`);
    await pause(3500);
    await studio.screenshot({ path: `${out}/01-ok-studio.png` });
    if (await studio.$("iframe.vt-player, iframe.vc-player")) throw new Error("studio: a live player in the editor");
    must((await studio.innerText("body")).replace(/\s+/g, " "), ["LIVE ·"], [], "studio: ");
  });
  await scene("04-touch-keeps-tv", "ok", async ({ display, studio, view }) => {
    const api = (method, url, body) => studio.evaluate(async ([m, u, b]) => {
      const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: b ? JSON.stringify(b) : undefined });
      const j = r.status === 204 ? {} : await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      return j;
    }, [method, url, body]);
    // The TV view drifts to a Home view after 10 s untouched.
    const home = await api("POST", "/api/views", { name: "Home", aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${home.id}/draft`, { draft: { ...home.draft, widgets: [{ id: "t", type: "text", x: 10, y: 10, w: 50, h: 20, props: { text: "HOME VIEW" } }] } });
    await api("POST", `/api/views/${home.id}/publish`);
    const tv = await api("GET", "/api/state").then((st) => st.views.find((v) => v.id === view.id));
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...tv.draft, idleView: home.id, idleSeconds: 10, widgets: tv.draft.widgets.map((w) => (w.type === "livetv" ? { ...w, props: { ...w.props, keepMinutes: 1 } } : w)) } });
    await api("POST", `/api/views/${view.id}/publish`);
    await pause(2500);
    await display.waitForSelector("iframe.vt-player");
    await display.frameLocator("iframe.vt-player").locator("body").click();
    await pause(16000);
    if (!(await display.$("iframe.vt-player"))) throw new Error("touch-keeps: the TV left while the picture was in use");
    await pause(60000);
    if (!(await display.$("text=HOME VIEW"))) throw new Error("touch-keeps: still on the TV after keepMinutes + idle time");
  });
  await scene("02-none-live", "none-live", async ({ body }) => {
    must(await body(), ["Nothing is live right now", "Watching: ABC News"], ["reach YouTube"], "none-live: ");
  });
  await scene("03-all-down", "all-down", async ({ body }) => {
    must(await body(), ["reach YouTube"], ["Nothing is live", "Finding what"], "all-down: ");
  });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Video smoke passed, console errors: 0:", out);
} finally {
  await browser.close();
}
