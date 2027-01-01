// Headless check of the Music visualizer against scripts/dev-mock.js:
//   node scripts/smoke-visualizer.mjs <outDir> [play|mono|idle|down]
// One scene per run (runs can go side by side). Playing: every look must move
// and show the song. Idle and feed-down must say so. FAILS on any console error.
// Needs Playwright with Chromium.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-visualizer";
mkdirSync(out, { recursive: true });
const scene = process.argv[3] || "play", n = ["play", "mono", "idle", "down"].indexOf(scene);
const DP = 3710 + n * 2, AP = DP + 1, errors = [];
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, VIZ_SCENE: scene, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
let browser;
try {
  await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { if (/calls \S+\/dev\/calls/.test(String(b))) resolve(); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  browser = await chromium.launch();
  const studio = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await studio.goto(`http://127.0.0.1:${AP}`);
  await studio.fill("input[name=code]", "dev-setup");
  await studio.fill("input[name=username]", "admin");
  await studio.fill("input[name=password]", "dev-password-1");
  await studio.click("button[type=submit]");
  await studio.waitForSelector("text=Screens");
  const api = (method, url, body) => studio.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: b ? JSON.stringify(b) : undefined });
    const j = r.status === 204 ? {} : await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
  }, [method, url, body]);
  const view = await api("POST", "/api/views", { name: "Visualizer", aspect: { w: 1280, h: 800 } });
  const display = await browser.newPage({ viewport: { width: 788, height: 492 } });
  display.on("console", (m) => { if (m.type() === "error" && !/api\/viz\/art|404/.test(m.text() + m.location().url)) errors.push(m.text()); });
  display.on("pageerror", (e) => errors.push(e.message));
  await display.goto(`http://127.0.0.1:${DP}`);
  await display.waitForSelector("#pairCode:not(:empty)");
  const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Visualizer screen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  const looks = ["pulse", "bars", "warp"];
  for (const style of scene === "play" ? looks : ["mix"]) {
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: [
      { id: "a", type: "visualizer", x: 0, y: 0, w: 100, h: 100, props: { style, palette: "cover", showTitle: true, nudge: 0, size: 4 } }] } });
    await api("POST", `/api/views/${view.id}/publish`);
    await display.waitForSelector("canvas.vz-canvas");
    await display.waitForTimeout(2500);
    await display.screenshot({ path: `${out}/${scene}-${style}.png` });
    const want = scene === "down" ? "Can't hear the music system" : scene === "idle" ? "Waiting for music" : "";
    const note = await display.evaluate(() => document.querySelector(".vz-note").textContent);
    if (note !== want) throw new Error(`${scene}/${style}: note says "${note}", want "${want}"`);
    if (!want && !(await display.isVisible(".vz-title"))) throw new Error(`${scene}/${style}: no song title`);
    // The picture must move with the sound, and stay still when there is none to hear.
    const moved = await display.evaluate(async () => {
      const c = document.querySelector("canvas.vz-canvas"), x = c.getContext("2d");
      const grab = () => x.getImageData(0, 0, c.width, c.height).data, a = grab();
      await new Promise((r) => setTimeout(r, 180));
      const b = grab(); let n = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++;
      return n / (a.length / 4);
    });
    if (!want) {
      // Colours come from the cover: orange for "play", silver for "mono".
      const seen = await display.evaluate(() => {
        const c = document.querySelector("canvas.vz-canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, Math.floor(c.height * 0.8)).data, n = { warm: 0, cool: 0, grey: 0 };
        for (let i = 0; i < d.length; i += 4) {
          const [r, g, b] = [d[i], d[i + 1], d[i + 2]], hi = Math.max(r, g, b), lo = Math.min(r, g, b);
          if (hi < 110) continue;
          if ((hi - lo) / hi < 0.25) n.grey++; else if (r > b) n.warm++; else n.cool++;
        }
        return n;
      });
      const ok = scene === "mono" ? seen.grey > (seen.warm + seen.cool) * 3 : seen.warm > seen.cool * 3;
      if (!ok) throw new Error(`${scene}/${style}: wrong colours for the cover: ${JSON.stringify(seen)}`);
    }
    console.log(`${scene}/${style}: ${(moved * 100).toFixed(2)}% of the picture changed in 0.18 s`);
    if (!want && moved < 0.002) throw new Error(`${scene}/${style}: the picture is not moving`);
    if (scene === "down" && moved > 0) throw new Error("down: should be still");
  }
  if (scene === "play") {
    // Studio says "warp" now. Taps go round all four, a reload keeps the
    // choice, and a new choice in Studio wins over it.
    const named = () => display.textContent(".vz-label");
    const tap = async (want) => {
      await display.mouse.click(394, 180);
      await display.waitForTimeout(500);
      const got = await named(), on = await display.evaluate(() => getComputedStyle(document.querySelector(".vz-label")).opacity);
      if (got !== want || Number(on) < 0.9) throw new Error(`tap: "${got}" at opacity ${on}, want "${want}"`);
    };
    for (const want of ["Surprise me", "Album pulse", "Glowing bars", "Star flight", "Surprise me", "Album pulse", "Glowing bars"]) await tap(want);
    await display.screenshot({ path: `${out}/tap-bars.png` });
    await display.waitForTimeout(2200);
    if (Number(await display.evaluate(() => getComputedStyle(document.querySelector(".vz-label")).opacity)) > 0.05) throw new Error("tap: the name stayed on screen");
    await display.reload();
    await display.waitForSelector("canvas.vz-canvas");
    await display.waitForTimeout(1500);
    await display.mouse.click(394, 180); await display.waitForTimeout(300);
    if ((await named()) !== "Star flight") throw new Error("tap: the choice was lost on reload: " + await named());
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: [
      { id: "a", type: "visualizer", x: 0, y: 0, w: 100, h: 100, props: { style: "pulse", palette: "cover", showTitle: true, nudge: 0, size: 4 } }] } });
    await api("POST", `/api/views/${view.id}/publish`);
    await display.waitForTimeout(2500);
    await display.mouse.click(394, 180); await display.waitForTimeout(300);
    if ((await named()) !== "Glowing bars") throw new Error("tap: Studio's new choice did not win: " + await named());
    console.log("taps: PASS");
  }
  if (errors.length) throw new Error("console errors: " + errors.join(" | "));
  console.log("PASS, 0 console errors");
} finally { if (browser) await browser.close(); mock.kill(); }
