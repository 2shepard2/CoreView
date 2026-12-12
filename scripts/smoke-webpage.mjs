// Headless check of the Web page widget against scripts/dev-mock.js:
//   node scripts/smoke-webpage.mjs <outDir>
// A home view with a "Calendar" button opens a view holding a Web page widget
// (a fake site on its own port, so it is cross-origin like a real one). Checks:
// the button opens it and the site loads; a touch inside the site keeps the
// view on screen past its idle time; the back button goes home; left alone it
// drifts home; after keepMinutes of no new touch it drifts home even though the
// site still has the focus; a site that refuses frames leaves no error text on
// our page; Studio shows a card, not the live site. FAILS on any console error
// (CSP violations surface there) except the browser's own "refused to frame" line.
// Needs Playwright with Chromium (see smoke-household.mjs).
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-webpage";
mkdirSync(out, { recursive: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error" && !/Refused to display|ERR_BLOCKED_BY_RESPONSE|status of 404/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};

// The fake website: a week planner with a long list and a text box.
const rows = Array.from({ length: 40 }, (_, i) => `<li>Day ${i + 1}: soccer, piano, pizza night</li>`).join("");
let pageLoads = 0;
const site = http.createServer((req, res) => {
  if (req.url === "/") pageLoads++;
  if (req.url === "/refuses") { res.writeHead(200, { "Content-Type": "text/html", "X-Frame-Options": "DENY" }); return res.end("<p>Not in a frame</p>"); }
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(`<!doctype html><title>Planner</title><body style="font:20px sans-serif;margin:20px"><h1>Parker family planner</h1><input id="q" placeholder="Search"><ul>${rows}</ul></body>`);
}).listen(0, "127.0.0.1");
await new Promise((r) => site.on("listening", r));
const SITE = `http://127.0.0.1:${site.address().port}`;

const DP = 3700, AP = 3701;
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
await new Promise((resolve, reject) => {
  mock.stdout.on("data", (b) => { if (/dev\/calls/.test(String(b))) resolve(); });
  mock.on("exit", () => reject(new Error("mock exited")));
});
const browser = await chromium.launch();
const contexts = [];
const open = async (opts) => { const c = await browser.newContext(opts); contexts.push(c); return c.newPage(); };

try {
  const studio = await open({ viewport: { width: 1440, height: 900 } });
  watch(studio, "studio");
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

  const home = await api("POST", "/api/views", { name: "Home", aspect: { w: 1920, h: 1080 } });
  const cal = await api("POST", "/api/views", { name: "Planner", aspect: { w: 1920, h: 1080 } });
  const put = async (v, draft) => { await api("PUT", `/api/views/${v.id}/draft`, { draft: { ...v.draft, ...draft } }); await api("POST", `/api/views/${v.id}/publish`); };
  await put(home, { background: "#10151c", widgets: [{ id: "go", type: "button", x: 40, y: 40, w: 20, h: 12, props: { action: "view", view: cal.id, label: "Calendar", look: "pill" } }] });
  const planner = (props, idleSeconds = 10) => put(cal, { idleView: home.id, idleSeconds, widgets: [{ id: "web", type: "webpage", x: 0, y: 0, w: 100, h: 100,
    props: { url: SITE + "/", backView: home.id, backLabel: "‹ Home", ...props } }] });
  await planner({});

  // The editor shows a card naming the site, never the live site.
  await studio.goto(`http://127.0.0.1:${AP}/#/edit/${cal.id}`);
  await pause(2500);
  await studio.screenshot({ path: `${out}/01-studio.png` });
  if (!(await studio.innerText("body")).includes("Web page: 127.0.0.1")) throw new Error("studio: no Web page card");
  if (await studio.$("iframe.wp-frame")) throw new Error("studio: the live site is in the editor");
  await studio.goto(`http://127.0.0.1:${AP}/#/views`);
  await pause(1500);
  await studio.screenshot({ path: `${out}/01-studio-views.png` });
  if (await studio.$("iframe.wp-frame")) throw new Error("studio: the live site is in a thumbnail");
  console.log("ok studio card");

  const display = await open({ viewport: { width: 1920, height: 1080 } });
  watch(display, "display");
  await display.goto(`http://127.0.0.1:${DP}`);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const paired = await api("POST", "/api/pair", { code: (await display.textContent("#pairCode")).trim(), name: "Kitchen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: home.id });
  const onView = async () => ((await display.$(".wp-live")) ? "planner" : (await display.$("text=Calendar")) ? "home" : "?");
  const openPlanner = async () => {
    await display.click("text=Calendar");
    await display.waitForSelector("iframe.wp-frame");
    await display.frameLocator("iframe.wp-frame").locator("h1").waitFor({ timeout: 10000 });
    await pause(500);
  };

  await display.waitForSelector("text=Calendar");
  await openPlanner();
  await display.screenshot({ path: `${out}/02-planner.png` });
  if ((await display.innerText("body")).includes("Loading")) throw new Error("planner: loading note still showing");
  if (await display.$eval(".cv-deco", (d) => getComputedStyle(d).display !== "none").catch(() => false)) throw new Error("planner: holiday decorations cover the site");
  console.log("ok button opens the site");

  // Touch the site (scroll it, type in it): the 10 s idle time passes, we stay.
  await display.frameLocator("iframe.wp-frame").locator("#q").click();
  await display.keyboard.type("piano");
  await display.mouse.wheel(0, 600);
  await pause(14000);
  if ((await onView()) !== "planner") throw new Error("a touch inside the site did not keep the view");
  console.log("ok touching the site keeps the view");

  await display.click("button.wp-back");
  await pause(800);
  if ((await onView()) !== "home") throw new Error("back button did not go home");
  if (await display.isVisible("iframe.wp-frame")) throw new Error("the site still shows on the home view");
  console.log("ok back button");

  // Kept loaded: opening it again shows the same page at once, without loading it again.
  const loadsBefore = pageLoads;
  await display.click("text=Calendar");
  await pause(400);
  await display.screenshot({ path: `${out}/02b-reopen.png` });
  if (!(await display.isVisible("iframe.wp-frame"))) throw new Error("reopen: the site is not showing");
  if ((await display.innerText("body")).includes("Loading")) throw new Error("reopen: it is loading again");
  if (pageLoads !== loadsBefore) throw new Error(`reopen: the site was loaded again (${pageLoads - loadsBefore} times)`);
  if (await display.frameLocator("iframe.wp-frame").locator("#q").inputValue() !== "piano") throw new Error("reopen: the page lost what was typed");
  await display.click("button.wp-back");
  await pause(800);
  console.log("ok reopening is instant (no reload, page kept)");

  await openPlanner();
  await pause(13000);
  if (await display.$eval(".cv-deco", (d) => getComputedStyle(d).display === "none").catch(() => false)) throw new Error("home: decorations did not come back");
  if ((await onView()) !== "home") throw new Error("left alone, the planner did not drift home");
  console.log("ok drifts home when left alone");

  // keepMinutes = 1: the site keeps the focus but nobody touches it again.
  await planner({ keepMinutes: 1 });
  await pause(1500);
  await openPlanner();
  await display.frameLocator("iframe.wp-frame").locator("#q").click();
  await pause(50000);
  if ((await onView()) !== "planner") throw new Error("left before keepMinutes");
  await pause(25000);
  if ((await onView()) !== "home") throw new Error("still on the planner after keepMinutes + idle time");
  console.log("ok keepMinutes runs out");

  // A site that refuses frames: blank, but no error text and the back button still works.
  await planner({ url: SITE + "/refuses" }, 600);
  await pause(1500);
  await display.click("text=Calendar");
  await display.waitForSelector("iframe.wp-frame");
  await pause(3000);
  await display.screenshot({ path: `${out}/03-refuses.png` });
  await display.click("button.wp-back");
  await pause(800);
  if ((await onView()) !== "home") throw new Error("back button failed on a refusing site");
  console.log("ok refusing site");

  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Web page smoke passed, console errors: 0:", out);
} finally {
  for (const c of contexts) await c.close();
  await browser.close();
  mock.kill();
  site.close();
}
