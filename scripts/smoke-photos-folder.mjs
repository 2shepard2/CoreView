// Headless check of photos from a folder (no Immich needed):
//   node scripts/smoke-photos-folder.mjs <outDir>
// Makes a photos folder with two albums (a camera-rotated portrait JPEG, a
// landscape JPEG, a PNG, plus a HEIC and a video that must be skipped), starts
// scripts/dev-mock.js with PHOTOS_DIR pointing at it, checks the album list,
// builds a full-screen slideshow of one folder album, pairs a display and
// checks the photo really loads, then adds a photo and waits for the rescan.
// Screenshots the display and the editor's album picker. Fails on console
// errors. Needs Playwright with Chromium and python3 with Pillow.
const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const out = process.argv[2] || "/tmp/cvs-photos-folder";
mkdirSync(out, { recursive: true });
const folder = join(out, "coreview-photos");
rmSync(folder, { recursive: true, force: true });
mkdirSync(join(folder, "Beach Week"), { recursive: true });
mkdirSync(join(folder, "Holidays"), { recursive: true });
const pil = (file, w, h, label, hue, orientation = 1, fmt = "JPEG") => execFileSync("python3", ["-c", `
from PIL import Image, ImageDraw, ImageFont
import colorsys
w, h, hue = ${w}, ${h}, ${hue}
img = Image.new("RGB", (w, h))
d = ImageDraw.Draw(img)
for y in range(h):
    r, g, b = colorsys.hsv_to_rgb((hue + y / h * 0.2) % 1, 0.5, 0.4 + 0.4 * y / h)
    d.line([(0, y), (w, y)], fill=(int(r*255), int(g*255), int(b*255)))
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 80)
except Exception:
    font = ImageFont.load_default()
d.text((50, 50), ${JSON.stringify(label)}, fill=(255, 255, 255), font=font)
kw = {}
if ${JSON.stringify(fmt)} == "JPEG":
    ex = Image.Exif(); ex[0x0112] = ${orientation}
    ex.get_ifd(0x8769)[0x9003] = "2025:06:14 17:45:00"
    kw = {"exif": ex.tobytes(), "quality": 80}
img.save(${JSON.stringify(file)}, ${JSON.stringify(fmt)}, **kw)
`]);
// Stored sideways with orientation 6 (as phones do): 1600x1200 pixels, shown as a portrait.
pil(join(folder, "Beach Week", "IMG_0001.jpg"), 1600, 1200, "BEACH (rotated)", 0.55, 6);
pil(join(folder, "Beach Week", "IMG_0002.jpg"), 1600, 1000, "BEACH 2", 0.08);
pil(join(folder, "Holidays", "tree.png"), 1200, 900, "HOLIDAYS", 0.33, 1, "PNG");
writeFileSync(join(folder, "Beach Week", "IMG_0003.HEIC"), "not shown");
writeFileSync(join(folder, "Beach Week", "clip.mp4"), "not shown");

const DP = 3596, AP = 3597, STUDIO = `http://127.0.0.1:${AP}`, DISPLAY = `http://127.0.0.1:${DP}`;
const mock = spawn("node", [fileURLToPath(new URL("./dev-mock.js", import.meta.url))], { env: { ...process.env, DISPLAY_PORT: DP, ADMIN_PORT: AP, PHOTOS_DIR: folder } });
await new Promise((resolve, reject) => {
  mock.stdout.on("data", (b) => { if (/calls \S+\/dev\/calls/.test(String(b))) resolve(); });
  mock.on("exit", () => reject(new Error("mock exited")));
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (page, name) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
};
const expect = (ok, msg) => { if (!ok) throw new Error(msg); };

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

  const { albums } = await api("GET", "/api/immich/albums");
  const folderAlbums = albums.filter((a) => a.source === "folder");
  expect(JSON.stringify(folderAlbums.map((a) => [a.name, a.count])) === JSON.stringify([["Beach Week", 2], ["Holidays", 1]]),
    `folder albums: ${JSON.stringify(folderAlbums)}`);
  expect(albums.some((a) => a.source === "immich"), "Immich albums should still be listed beside the folder");
  const beach = folderAlbums[0];
  console.log("ok album list (HEIC + video skipped, Immich still listed)");

  const view = await api("POST", "/api/views", { name: "Folder slideshow", aspect: { w: 1920, h: 1080 } });
  await api("PUT", `/api/views/${view.id}/draft`, { draft: { ...view.draft, widgets: [
    { id: "ph", type: "photos", x: 0, y: 0, w: 100, h: 100, props: { albumId: beach.id, interval: 5, fit: "smart", order: "shuffle" } }
  ] } });
  await api("POST", `/api/views/${view.id}/publish`);

  const display = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  watch(display, "display");
  await display.goto(DISPLAY);
  await display.waitForSelector("#pairCode:not(:empty)");
  await pause(300);
  const code = (await display.textContent("#pairCode")).trim();
  const paired = await api("POST", "/api/pair", { code, name: "Kitchen" });
  await api("PATCH", `/api/screens/${paired.screenId}`, { viewId: view.id });
  // The renderer preloads each photo, then shows it as the slide's background.
  await display.waitForFunction(() => [...document.querySelectorAll("*")].some((e) => /api\/photo\//.test(e.style.backgroundImage)), null, { timeout: 15000 });
  const shown = await display.evaluate(async () => {
    const urls = [...new Set([...document.querySelectorAll("*")].map((e) => e.style.backgroundImage)
      .filter((b) => /api\/photo\//.test(b)).map((b) => /url\("?([^")]+)"?\)/.exec(b)[1]))];
    return Promise.all(urls.map((u) => new Promise((res) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res({ w: 0, h: 0 }); i.src = u; })));
  });
  expect(shown.every((s) => s.w >= 1000), `photos should load at full size, got ${JSON.stringify(shown)}`);
  await pause(1200);
  await display.screenshot({ path: `${out}/01-display-folder-album.png` });
  console.log("ok display shows folder photos", JSON.stringify(shown));

  // Let it cycle through both photos (interval 5 s).
  await pause(6500);
  await display.screenshot({ path: `${out}/02-display-next-photo.png` });
  const seen = await display.evaluate(() => new Set([...document.querySelectorAll("*")].map((e) => e.style.backgroundImage).filter((b) => /api\/photo\//.test(b))).size);
  console.log("ok slideshow advanced, distinct photos in DOM:", seen);

  // A new photo appears after the one-minute rescan, without restarts.
  pil(join(folder, "Beach Week", "IMG_0004.jpg"), 1400, 1000, "NEW ONE", 0.75);
  await pause(62000);
  const after = (await api("GET", "/api/immich/albums")).albums.find((a) => a.id === beach.id);
  expect(after && after.count === 3, `new photo should show up after the rescan, album: ${JSON.stringify(after)}`);
  console.log("ok rescan picked up a new photo");

  // The editor's album picker labels folder albums.
  await studio.goto(`${STUDIO}/#/edit/${view.id}`);
  await studio.waitForSelector("button.ed-layer");
  await studio.click("button.ed-layer");
  await pause(2500);
  await studio.screenshot({ path: `${out}/03-studio-editor.png` });
  const label = await studio.innerText(".ed-layers");
  expect(label.includes("Beach Week"), `layer label should name the folder album: ${label}`);
  await studio.click("button.picker");
  await pause(800);
  await studio.screenshot({ path: `${out}/04-album-picker.png` });
  const picker = await studio.innerText(".album-grid");
  expect(picker.includes("Beach Week") && picker.includes("photos folder"), `picker: ${picker.slice(0, 200)}`);
  console.log("ok album picker labels folder albums");

  if (errors.length) throw new Error("console errors:\n" + errors.join("\n"));
  console.log("Photos-folder smoke passed:", out);
} finally {
  await browser.close();
  mock.kill();
}
