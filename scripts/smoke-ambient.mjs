// Headless check of the Ambient widget against scripts/dev-mock.js:
//   node scripts/smoke-ambient.mjs <outDir>
// Each look fills a 1920x1080 screen for a few seconds. The canvas must have its
// real size (2.17.3: a view that opened on it drew a 1x1 canvas stretched over
// the screen, i.e. a black screen) and the stars must show (enough lit pixels).
// FAILS on any console error. Needs Playwright with Chromium.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-ambient";
mkdirSync(out, { recursive: true });
const DP = 3694, AP = 3695, errors = [];
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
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
  const view = await api("POST", "/api/views", { name: "Ambient", aspect: { w: 1920, h: 1080 } });
  const display = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  display.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  display.on("pageerror", (e) => errors.push(e.message));
  await display.goto(`http://127.0.0.1:${DP}`);
  await display.waitForSelector("#pairCode:not(:empty)");
  const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Ambient screen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  for (const [style, palette, minLit] of [["stars", "ocean", 0.001], ["aurora", "aurora", 0], ["lava", "sunset", 0]]) {
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#000000", widgets: [
      { id: "a", type: "ambient", x: 0, y: 0, w: 100, h: 100, props: { style, palette, speed: 5 } }] } });
    await api("POST", `/api/views/${view.id}/publish`);
    await display.waitForSelector("canvas.cv-ambient-canvas");
    await display.waitForTimeout(6000);
    await display.screenshot({ path: `${out}/${style}.png` });
    const cw = await display.evaluate(() => document.querySelector("canvas.cv-ambient-canvas").width);
    if (cw < 100) throw new Error(`${style}: canvas is ${cw} px wide, not sized to the screen`);
    const lit = await display.evaluate(() => {
      const c = document.querySelector("canvas.cv-ambient-canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 300) n++;
      return n / (d.length / 4);
    });
    console.log(`${style}: ${(lit * 100).toFixed(2)}% of pixels clearly lit`);
    if (lit < minLit) throw new Error(`${style}: too dark (${(lit * 100).toFixed(2)}% lit, want ${minLit * 100}%)`);
  }
  if (errors.length) throw new Error("console errors: " + errors.join(" | "));
  console.log("PASS, 0 console errors");
} finally { if (browser) await browser.close(); mock.kill(); }
