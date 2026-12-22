// Headless check of the editor's "+ Add ..." buttons against scripts/dev-mock.js:
//   node scripts/smoke-add-rows.mjs <outDir>
// Lists that are not about Home Assistant (topics, feeds, channels) add a row to
// fill in; only lists that need an entity open the entity picker. Each added row
// must still be there after the server has cleaned the draft.
// Needs Playwright with Chromium (see smoke-household.mjs).
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-add-rows";
mkdirSync(out, { recursive: true });
const DP = 3690, AP = 3691, errors = [];
const check = (ok, what) => { if (!ok) throw new Error(what); console.log("ok", what); };
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
let browser;
try {
  await new Promise((resolve, reject) => {
    mock.stdout.on("data", (b) => { if (/calls \S+\/dev\/calls/.test(String(b))) resolve(); });
    mock.on("exit", () => reject(new Error("mock exited")));
  });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${AP}`);
  await page.fill("input[name=code]", "dev-setup");
  await page.fill("input[name=username]", "admin");
  await page.fill("input[name=password]", "dev-password-1");
  await page.click("button[type=submit]");
  await page.waitForSelector("text=Screens");
  const api = (method, url, body) => page.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: b ? JSON.stringify(b) : undefined });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
  }, [method, url, body]);
  const at = { x: 5, y: 5, w: 80, h: 80 };
  const open = async (type, props) => {
    const v = await api("POST", "/api/views", { name: `Add ${type}`, aspect: { w: 1920, h: 1080 } });
    await api("PUT", `/api/views/${v.id}/draft`, { draft: { ...v.draft, widgets: [{ id: "w", type, ...at, props }] } });
    await page.goto(`http://127.0.0.1:${AP}/#/views`); await page.reload();
    await page.goto(`http://127.0.0.1:${AP}/#/edit/${v.id}`);
    await page.click(".ed-layer");
    return v.id;
  };
  // Click, and wait for the cleaned draft to come back from the server.
  const add = async (label) => {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/draft"), { timeout: 8000 }),
      page.click(`button:text-is("${label}")`)
    ]);
    return (await res.json()).draft.widgets[0].props;
  };
  const picker = () => page.locator("text=Choose a Home Assistant entity").count();

  await open("news", { topics: [{ topic: "news" }] });
  let p = await add("+ Add topic");
  check(await picker() === 0, "a topic does not ask for an entity");
  check(p.topics.length === 2 && p.topics[1].topic === "world", "the next unused topic is added and kept");
  await page.screenshot({ path: `${out}/topic.png` });
  p = await add("+ Add feed address (https://...)");
  check(await picker() === 0 && p.feeds.length === 1 && p.feeds[0].url === "", "a feed adds a blank row to fill in");

  await open("gas", {});
  await page.click('button:text-is("+ Add name")');
  await page.waitForSelector("text=Choose a Home Assistant entity");
  check(true, "a gas station still asks for its price sensor");

  await open("calendar", {});
  await page.click('button:text-is("+ Add calendar")');
  await page.waitForSelector("text=Choose a calendar");
  check(true, "a calendar still opens the calendar picker");
  if (errors.length) throw new Error("console errors: " + errors.join(" | "));
  console.log("PASS, 0 console errors");
} finally { if (browser) await browser.close(); mock.kill(); }
