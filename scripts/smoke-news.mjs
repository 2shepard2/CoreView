// Headless check of the Headlines widget against scripts/dev-mock.js:
//   node scripts/smoke-news.mjs <outDir>
// One fresh mock per scene (NEWS_SCENE picks what the fake feeds at
// /dev/feed/<a-f>.xml answer): the list, the one-at-a-time ticker, one feed
// down, every feed down, valid-but-empty feeds, and a real-size scene (6 feeds,
// 30 items each, very long headlines, small screen). Screenshots each, asserts
// the words that must be on screen (and the ones that must not), checks nothing
// overflows its box, and FAILS on any console error (CSP violations surface there).
// Needs Playwright with Chromium (see smoke-household.mjs).
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-news";
mkdirSync(out, { recursive: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};

const browser = await chromium.launch();
let n = 0;

async function scene(name, newsScene, { feeds = ["a", "b"], props = {}, viewport = { width: 1280, height: 720 }, words = [], absent = [], after } = {}) {
  const DP = 3600 + n * 2, AP = DP + 1; n++;
  const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, NEWS_SCENE: newsScene } });
  const haUrl = await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { const m = /calls (\S+)\/dev\/calls/.exec(String(b)); if (m) resolve(m[1]); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  const contexts = [];
  const open = async (opts) => { const c = await browser.newContext(opts); contexts.push(c); return c.newPage(); };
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
    const view = await api("POST", "/api/views", { name: "News", aspect: { w: 1920, h: 1080 } });
    const widgetProps = { title: "Headlines", feeds: feeds.map((f) => ({ url: `${haUrl}/dev/feed/${f}.xml`, label: "" })), ...props };
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#10151c", widgets: [
      { id: "news", type: "news", x: 5, y: 5, w: 90, h: 90, props: widgetProps }
    ] } });
    await api("POST", `/api/views/${view.id}/publish`);
    const display = await open({ viewport });
    watch(display, name + " display");
    await display.goto(`http://127.0.0.1:${DP}`);
    await display.waitForSelector("#pairCode:not(:empty)");
    await pause(300);
    const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "News screen" });
    await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
    await display.waitForSelector(".nw-box");
    await pause(newsScene === "all-down" ? 26000 : 3500); // all-down: past the first-fetch grace
    const body = async () => (await display.innerText("body")).replace(/\s+/g, " ");
    await display.screenshot({ path: `${out}/${name}.png` });
    const text = await body();
    for (const w of words) if (!text.includes(w)) throw new Error(`${name}: expected "${w}" on screen, saw: ${text.slice(0, 300)}`);
    for (const w of absent) if (text.includes(w)) throw new Error(`${name}: did not expect "${w}" on screen`);
    // Nothing sticks out of the widget or the list, and no emoji or links on the display.
    const bad = await display.evaluate(() => {
      const box = document.querySelector(".nw-box"), list = document.querySelector(".nw-list"), problems = [];
      if (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) problems.push("widget box overflows " + box.scrollHeight + "/" + box.clientHeight);
      if (list) {
        const lb = list.getBoundingClientRect();
        for (const r of list.querySelectorAll(".nw-row, .nw-one")) { const b = r.getBoundingClientRect(); if (b.bottom > lb.bottom + 1 || b.top < lb.top - 1) problems.push("row outside list (" + Math.round(b.top) + "-" + Math.round(b.bottom) + " in " + Math.round(lb.top) + "-" + Math.round(lb.bottom) + ")"); }
        for (const h of list.querySelectorAll(".nw-big, .nw-head")) if (h.scrollWidth > h.clientWidth + 1) problems.push("headline wider than box");
      }
      if (document.querySelector(".nw-box a")) problems.push("a link on the display");
      return problems;
    });
    if (bad.length) throw new Error(`${name}: ${bad.join("; ")}`);
    if (after) await after({ display, body, out, name });
    if (name === "01-list") {
      await studio.goto(`http://127.0.0.1:${AP}/#/views/${view.id}`);
      await pause(2500);
      await studio.screenshot({ path: `${out}/07-studio-editor.png` });
    }
    console.log("ok", name);
  } finally { for (const c of contexts) await c.close(); mock.kill(); } // close pages first: a dead mock makes them log failed loads
}

try {
  await scene("01-list", "ok", { words: ["Headlines", "Parker Falls Gazette", " ago"], absent: ["not answering", "Can't reach"] });
  await scene("02-ticker", "ok", { props: { layout: "ticker", seconds: 4 }, words: [" ago"], absent: ["not answering"],
    after: async ({ display, body, name }) => {
      const first = await display.innerText(".nw-big");
      await pause(5000);
      await display.screenshot({ path: `${out}/${name}-next.png` });
      const second = await display.innerText(".nw-big");
      if (first === second) throw new Error(`${name}: headline did not rotate ("${first}")`);
    } });
  await scene("03-one-feed-down", "one-down", { words: ["Parker Falls Gazette", "1 source not answering"], absent: ["Can't reach", "Courier"] });
  await scene("04-all-down", "all-down", { words: ["Can't reach the news sources"], absent: ["Parker", " ago"] });
  await scene("05-empty", "empty", { words: ["No recent headlines"], absent: ["Can't reach", "not answering"] });
  await scene("06-real-size", "real-size", { feeds: ["a", "b", "c", "d", "e", "f"], props: { count: 12 }, viewport: { width: 1024, height: 600 }, words: [" ago"] });
  await scene("07-real-size-ticker", "real-size", { feeds: ["a", "b", "c", "d", "e", "f"], props: { count: 12, layout: "ticker", seconds: 4 }, viewport: { width: 1024, height: 600 }, words: [" ago"] });
  await scene("08-real-size-portrait", "real-size", { feeds: ["a", "b", "c", "d", "e", "f"], props: { count: 12 }, viewport: { width: 600, height: 1024 }, words: [" ago"] });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Headlines smoke passed, console errors: 0:", out);
} finally {
  await browser.close();
}
