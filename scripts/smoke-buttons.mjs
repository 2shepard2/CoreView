// Headless check of the Button widget's soft pills against scripts/dev-mock.js:
//   node scripts/smoke-buttons.mjs <outDir>
// Gold and silver pills with line icons fill their boxes, centered, with no card
// behind them; a tap on one opens its view. FAILS on any console error.
// Needs Playwright with Chromium (see smoke-household.mjs).
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-buttons";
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
  const DP = 3880 + n * 2, AP = DP + 1; n++;
  const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, SCORES_SCENE: scoresScene } });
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
    const view = await api("POST", "/api/views", { name: "Home", aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#10151c", widgets } });
    await api("POST", `/api/views/${view.id}/publish`);
    const display = await open({ viewport: { width: 1920, height: 1080 } });
    watch(display, name + " display");
    await display.goto(`http://127.0.0.1:${DP}`);
    await display.waitForSelector("#pairCode:not(:empty)");
    await pause(300);
    const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Kitchen" });
    await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
    await display.waitForSelector(".hh-soft");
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

try {
  const PILLS = [
    { id: "cal", type: "button", x: 52, y: 40, w: 22, h: 10, props: { action: "view", view: "", label: "Calendar", look: "soft", glyph: "calendar", confirm: false, size: 3 } },
    { id: "tv", type: "button", x: 76, y: 40, w: 22, h: 10, props: { action: "view", view: "", label: "Watch TV", look: "soft", tone: "silver", glyph: "tv", confirm: false, size: 3 } },
    { id: "scr", type: "button", x: 52, y: 60, w: 30, h: 10, props: { action: "script", entity: "script.movie_time", label: "Movie time", look: "soft", glyph: "star", confirm: true, size: 3 } }
  ];
  await scene("01-soft", "ok", PILLS, async ({ display, studio, view, api }) => {
    const other = await api("POST", "/api/views", { name: "Other", aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${other.id}/draft`, { draft: { ...other.draft, widgets: [{ id: "t", type: "text", x: 10, y: 10, w: 50, h: 20, props: { text: "OTHER VIEW" } }] } });
    await api("POST", `/api/views/${other.id}/publish`);
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: PILLS.map((w) => w.props.action === "view" ? { ...w, props: { ...w.props, view: other.id } } : w) } });
    await api("POST", `/api/views/${view.id}/publish`);
    await pause(3000);
    await display.screenshot({ path: `${out}/01-soft.png` });
    const m = await display.$$eval(".hh-soft", (els) => els.map((e) => {
      const r = e.getBoundingClientRect(), b = e.parentNode.parentNode.getBoundingClientRect ? e.closest(".cv-widget").getBoundingClientRect() : r;
      const s = e.querySelector("svg"), cs = getComputedStyle(e.closest(".cv-widget"));
      return { cls: e.className, text: e.textContent, fill: r.width / b.width, cx: Math.abs((r.left + r.width / 2) - (b.left + b.width / 2)), icon: !!s, bg: cs.backgroundColor };
    }));
    if (m.length !== 3) throw new Error("soft: expected 3 pills, saw " + m.length);
    for (const p of m) {
      if (p.fill < 0.97 || p.cx > 2) throw new Error("soft: pill not filling/centered " + JSON.stringify(p));
      if (!p.icon) throw new Error("soft: no icon " + JSON.stringify(p));
      if (!/rgba\(0, 0, 0, 0\)|transparent/.test(p.bg)) throw new Error("soft: a card behind the pill " + p.bg);
    }
    if (!/hh-soft-gold/.test(m[0].cls) || !/hh-soft-silver/.test(m[1].cls)) throw new Error("soft: tones " + m.map((x) => x.cls));
    await display.click(".hh-soft >> text=Calendar");
    await display.waitForSelector("text=OTHER VIEW", { timeout: 5000 });
  });
  // One shared view whose idle return and Home button say "the screen's main view".
  await scene("02-main-link", "ok", PILLS.slice(0, 1), async ({ display, view, api }) => {
    const mk = async (name, widgets, extra = {}) => {
      const v = await api("POST", "/api/views", { name, aspect: { w: 1920, h: 1080 } });
      await api("PUT", `/api/views/${v.id}/draft`, { draft: { ...v.draft, ...extra, widgets } });
      await api("POST", `/api/views/${v.id}/publish`);
      return v;
    };
    const shared = await mk("Shared", [{ id: "t", type: "text", x: 10, y: 10, w: 50, h: 20, props: { text: "SHARED VIEW" } },
      { id: "home", type: "button", x: 70, y: 5, w: 20, h: 10, props: { action: "view", view: "main", label: "Home", look: "soft", tone: "silver", glyph: "home", confirm: false, size: 3 } }], { idleView: "main", idleSeconds: 8 });
    const pill = (label) => [{ id: "go", type: "button", x: 40, y: 40, w: 22, h: 10, props: { action: "view", view: shared.id, label, look: "soft", glyph: "calendar", confirm: false, size: 3 } },
      { id: "t", type: "text", x: 10, y: 10, w: 50, h: 20, props: { text: label.toUpperCase() + " DASH" } }];
    const second = await mk("Second", pill("Beta"));
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: pill("Alpha") } });
    await api("POST", `/api/views/${view.id}/publish`);
    await pause(3000);
    await display.click(".hh-soft >> text=Alpha"); await display.waitForSelector("text=SHARED VIEW");
    await display.click(".hh-soft >> text=Home"); await display.waitForSelector("text=ALPHA DASH", { timeout: 5000 });
    // The same shared view, reached from another dashboard, drifts back to that one.
    const st = await api("GET", "/api/state");
    await api("PATCH", `/api/screens/${st.screens[0].id}`, { viewId: second.id });
    await display.waitForSelector("text=BETA DASH", { timeout: 10000 });
    await display.click(".hh-soft >> text=Beta"); await display.waitForSelector("text=SHARED VIEW");
    await display.waitForSelector("text=BETA DASH", { timeout: 15000 });
  });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Buttons smoke passed, console errors: 0:", out);
} finally {
  await browser.close();
}
