// Headless check of the Team scores widget against scripts/dev-mock.js:
//   node scripts/smoke-sports.mjs <outDir>
// Builds a view with one Team scores widget, pairs a display, then walks the
// teams through their states by changing fake Team Tracker sensors
// (POST /dev/state): next game, live, final, bye week, team not found, Home
// Assistant silent, the spotlight card, and a real-size list (6 teams, long
// names). Screenshots each scene and checks the words that must be on screen.
// Fails on console errors (CSP violations included). Needs Playwright with Chromium.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-sports";
mkdirSync(out, { recursive: true });
const DP = 3498, AP = 3499, STUDIO = `http://127.0.0.1:${AP}`, DISPLAY = `http://127.0.0.1:${DP}`;
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP } });
const haUrl = await new Promise((resolve, reject) => {
  mock.stdout.on("data", (b) => { const m = /calls (\S+)\/dev\/calls/.exec(String(b)); if (m) resolve(m[1]); });
  mock.on("exit", () => reject(new Error("mock exited")));
});
const set = (changes) => fetch(`${haUrl}/dev/state`, { method: "POST", body: JSON.stringify(changes) });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};
const hrs = (h) => new Date(Date.now() + h * 3600e3).toISOString();

const team = (extra) => ({ friendly_name: "Team", sport: "football", league: "NFL", team_abbr: "FAL", team_name: "Falcons", team_colors: ["#a71930", "#000000"], team_record: "6-3", team_homeaway: "home",
  opponent_abbr: "RVB", opponent_name: "Rivertown Bears", opponent_colors: ["#0b162a", "#c83803"], tv_network: "FOX", ...extra });
const FAL = "sensor.team_falcons", COM = "sensor.team_comets", GHOST = "sensor.team_ghosts", NOPE = "sensor.team_nowhere";
const one = (layout, ...ids) => ({ teams: ids.map((e) => ({ entity: e, name: "" })), layout, size: 1.6 });
const scenes = [
  ["01-pre-game", one("list", FAL), { [FAL]: { state: "PRE", attributes: team({ date: hrs(26) }) } }, ["Falcons", "Next: vs Rivertown Bears", "FOX", "6-3"]],
  ["02-live", one("list", FAL), { [FAL]: { state: "IN", attributes: team({ date: hrs(-1), team_score: 21, opponent_score: 17, quarter: "3", clock: "4:12", last_play: "Short pass to the left for 8 yards", down_distance_text: "2nd and 7" }) } },
    ["LIVE", "21", "17", "3rd quarter", "4:12", "Short pass"]],
  ["03-final", one("list", FAL), { [FAL]: { state: "POST", attributes: team({ date: hrs(-4), team_score: 27, opponent_score: 20, team_winner: true, opponent_winner: false }) } }, ["Final", "Won", "27", "20"]],
  ["04-bye", one("list", COM), { [COM]: { state: "BYE", attributes: { friendly_name: "Comets", team_abbr: "COM", team_name: "Comets" } } }, ["Comets", "No game this week"]],
  ["05-not-found", one("list", GHOST), { [GHOST]: { state: "NOT_FOUND", attributes: { friendly_name: "Ghosts", team_abbr: "GHO", team_name: "Ghosts" } } }, ["Ghosts", "Can't find this team"]],
  ["06-ha-missing", one("list", NOPE), {}, ["Can't hear Home Assistant"]]
];
const bigNames = ["Northern Plains Thunderbirds", "Saint Augustine Mountaineers", "Lower Riverside Sea Lions", "Eastern Valley Wildcats", "Greater Harbor Ironworkers", "Westmoor Hollow Foxes"];
const BIG = bigNames.map((_, i) => `sensor.team_big${i}`);
const bigStates = {
  [BIG[0]]: { state: "IN", attributes: team({ team_abbr: "NPT", team_name: "Northern Plains Thunderbirds", opponent_name: "University of Southern Mississippi Golden Eagles", opponent_abbr: "USM", team_score: 14, opponent_score: 10, quarter: "2", clock: "8:41", team_rank: 7, team_record: "10-1", last_play: "Quarterback sacked at the Southern Mississippi 34 yard line for a loss of 7" }) },
  [BIG[1]]: { state: "PRE", attributes: team({ team_abbr: "SAM", team_name: "Saint Augustine Mountaineers", team_colors: ["#ffcc00", "#000000"], date: hrs(52), opponent_name: "Lower Riverside Sea Lions", team_homeaway: "away", tv_network: "ESPN2" }) },
  [BIG[2]]: { state: "POST", attributes: team({ team_abbr: "LRS", team_name: "Lower Riverside Sea Lions", team_colors: ["#0077c8", "#ffffff"], date: hrs(-30), team_score: 3, opponent_score: 31, opponent_winner: true, team_record: "2-8" }) },
  [BIG[3]]: { state: "BYE", attributes: { team_abbr: "EVW", team_name: "Eastern Valley Wildcats" } },
  [BIG[4]]: { state: "NOT_FOUND", attributes: { team_abbr: "GHI", team_name: "Greater Harbor Ironworkers" } },
  [BIG[5]]: { state: "PRE", attributes: team({ team_abbr: "WHF", team_name: "Westmoor Hollow Foxes", team_colors: ["#ffffff", "#222222"], date: hrs(5), opponent_name: "Cedar Falls Panthers", tv_network: "Big Ten Network" }) }
};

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
  const view = await api("POST", "/api/views", { name: "Team scores", aspect: { w: 1920, h: 1080 } });
  const publish = async (props, box = { x: 15, y: 10, w: 70, h: 80 }) => {
    await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, background: "#10151c", widgets: [{ id: "sc", type: "sports", ...box, props }] } });
    await api("POST", `/api/views/${view.id}/publish`);
  };
  await publish(one("list", FAL));
  const display = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  watch(display, "display");
  await display.goto(DISPLAY);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const code = (await display.textContent("#pairCode")).trim();
  const paired = await api("POST", "/api/pair", { code, name: "Scores screen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  await display.waitForSelector(".sp-root");

  const check = async (name, words, absent = []) => {
    await pause(2500);
    await display.screenshot({ path: `${out}/${name}.png` });
    const body = await display.innerText("body");
    for (const w of words) if (!body.includes(w)) throw new Error(`${name}: expected "${w}" on screen, saw: ${body.replace(/\s+/g, " ").slice(0, 300)}`);
    for (const w of absent) if (body.includes(w)) throw new Error(`${name}: did not expect "${w}" on screen`);
    console.log("ok", name);
  };
  for (const [name, props, states, words] of scenes) {
    await publish(props);
    await set(states);
    await check(name, words, name === "06-ha-missing" ? ["Next:", "LIVE"] : []);
  }
  // Spotlight: a live game wins over a game that is only coming up.
  await set({ [FAL]: scenes[0][2][FAL], [COM]: scenes[3][2][COM] });
  await publish(one("spotlight", COM, FAL));
  await check("07-spotlight-next", ["Next game", "Rivertown Bears", "FOX"]);
  await set({ [FAL]: scenes[1][2][FAL] });
  await check("08-spotlight-live", ["LIVE", "21", "17", "Short pass"]);
  await set({ [FAL]: scenes[2][2][FAL] });
  await check("09-spotlight-final", ["Final", "27", "20"]);
  // Real size: six teams with long names, one of every state, on a big widget and a small one.
  await set(bigStates);
  await publish({ teams: BIG.map((e) => ({ entity: e, name: "" })), layout: "list", size: 1.3 }, { x: 5, y: 3, w: 90, h: 94 });
  await check("10-real-size-six-teams", ["LIVE", "No game this week", "Can't find this team", "Final", "Next:"]);
  await publish({ teams: BIG.map((e) => ({ entity: e, name: "" })), layout: "list", size: 1.1 }, { x: 60, y: 0, w: 40, h: 100 });
  await check("11-real-size-narrow-column", ["LIVE", "No game this week"]);
  await publish({ teams: BIG.map((e) => ({ entity: e, name: "" })), layout: "spotlight", size: 1.2 }, { x: 10, y: 5, w: 80, h: 90 });
  await check("12-real-size-spotlight", ["LIVE", "Northern Plains"]);
  // Studio's editor preview of the same view.
  await studio.goto(`${STUDIO}/#/views/${view.id}`);
  await pause(2500);
  await studio.screenshot({ path: `${out}/13-studio-editor.png` });
  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Sports smoke passed, console errors: 0 ->", out);
} finally {
  await browser.close();
  mock.kill();
}
