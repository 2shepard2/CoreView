// Photos from a folder on disk, for households without Immich.
//
// Layout: every subfolder of the photos folder is an "album" (photos in
// deeper folders count toward their top-level album); photos lying directly
// in the folder form one album named after the folder. JPEG, PNG, GIF and
// WebP are shown; anything else (HEIC, videos) is skipped and counted.
//
// Displays and the editor never send a path: albums and photos are addressed
// by ids derived from their path (UUID-shaped, so they share the Immich
// routes), and only ids found by the last scan resolve to a file. Symlinks and
// hidden or NAS system folders are skipped, so nothing outside the folder can
// be served.
//
// Photos are served as they are (no resizing). Modern browsers turn photos
// upright from their EXIF orientation; very old screens (Chrome < 81) show a
// camera-rotated photo sideways.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" };
const SCAN_TTL_MS = 60 * 1000;
const MAX_PHOTOS = 20000;
const MAX_DEPTH = 6;
const MAX_FILE_BYTES = 40 * 1024 * 1024;
const HEAD_BYTES = 192 * 1024;
const SKIP_DIRS = /^(\.|@eaDir$|#recycle$|#snapshot$|\$RECYCLE\.BIN$|System Volume Information$|lost\+found$)/i;

function uuidOf(text) {
  const h = crypto.createHash("sha1").update(text).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// Width, height, EXIF orientation and capture date from the first bytes of a
// JPEG or PNG. Every field may be missing; nothing here throws.
function readImageInfo(buf) {
  const out = { width: 0, height: 0, orientation: 1, taken: null };
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
      out.width = buf.readUInt32BE(16); out.height = buf.readUInt32BE(20);
      return out;
    }
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return out;
    let i = 2;
    while (i + 4 <= buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buf.readUInt16BE(i + 2);
      const start = i + 4, end = Math.min(i + 2 + len, buf.length);
      if (marker === 0xe1 && end - start > 14 && buf.toString("latin1", start, start + 6) === "Exif\0\0") readExif(buf.subarray(start + 6, end), out);
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof && start + 5 <= buf.length) { out.height = buf.readUInt16BE(start + 1); out.width = buf.readUInt16BE(start + 3); break; }
      i += 2 + len;
    }
  } catch { /* a damaged header leaves the defaults */ }
  return out;
}

function readExif(t, out) {
  const le = t.toString("latin1", 0, 2) === "II";
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  if (u16(2) !== 42) return;
  const ifd = (off, visit) => {
    if (off + 2 > t.length) return;
    const n = u16(off);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > t.length) return;
      visit(u16(e), u16(e + 2), u32(e + 4), e + 8);
    }
  };
  let exifIfd = 0;
  ifd(u32(4), (tag, type, count, at) => {
    if (tag === 0x0112) out.orientation = u16(at) || 1;
    if (tag === 0x8769) exifIfd = u32(at);
  });
  if (exifIfd) ifd(exifIfd, (tag, type, count, at) => {
    if ((tag === 0x9003 || tag === 0x9004) && type === 2 && count >= 19 && !out.taken) {
      const s = t.toString("latin1", u32(at), u32(at) + 19);
      const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
      if (m && m[1] !== "0000") out.taken = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
    }
  });
}

function createFolderPhotos({ dir, log = () => {}, now = Date.now } = {}) {
  const root = dir ? path.resolve(dir) : "";
  const meta = new Map(); // abs path -> { key, info }
  let scanned = null; // { at, albums: Map(id -> album), photos: Map(id -> photo), skipped }

  const configured = () => {
    try { return Boolean(root) && fs.statSync(root).isDirectory(); } catch { return false; }
  };

  function infoFor(file, st) {
    const key = `${st.size}:${st.mtimeMs}`;
    const hit = meta.get(file);
    if (hit && hit.key === key) return hit.info;
    let info = { width: 0, height: 0, orientation: 1, taken: null };
    try {
      const fd = fs.openSync(file, "r");
      try {
        const buf = Buffer.alloc(Math.min(HEAD_BYTES, st.size));
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        info = readImageInfo(buf.subarray(0, n));
      } finally { fs.closeSync(fd); }
    } catch (err) { log(`photos folder: can't read ${path.basename(file)}: ${err.code || err.message}`); }
    meta.set(file, { key, info });
    return info;
  }

  function walk(abs, depth, onFile) {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.isSymbolicLink() || SKIP_DIRS.test(e.name)) continue;
      const p = path.join(abs, e.name);
      if (e.isDirectory()) { if (depth < MAX_DEPTH) walk(p, depth + 1, onFile); }
      else if (e.isFile()) onFile(p);
    }
  }

  function scan() {
    if (scanned && now() - scanned.at < SCAN_TTL_MS) return scanned;
    const albums = new Map(), photos = new Map(), seen = new Set();
    let skipped = 0;
    if (configured()) {
      const add = (albumName, albumRel, file) => {
        const type = TYPES[path.extname(file).toLowerCase()];
        if (!type) { skipped++; return; }
        if (photos.size >= MAX_PHOTOS) { skipped++; return; }
        let st;
        try { st = fs.statSync(file); } catch { return; }
        if (!st.size || st.size > MAX_FILE_BYTES) { skipped++; return; }
        const rel = path.relative(root, file);
        const albumId = uuidOf(`album:${albumRel}`);
        let album = albums.get(albumId);
        if (!album) { album = { id: albumId, name: albumName, photos: [] }; albums.set(albumId, album); }
        const info = infoFor(file, st);
        let { width: w, height: h } = info;
        if (info.orientation >= 5 && info.orientation <= 8) [w, h] = [h, w];
        const photo = {
          id: uuidOf(`photo:${rel}`), file, type,
          date: info.taken || new Date(st.mtimeMs).toISOString(),
          portrait: w && h ? h > w : false
        };
        seen.add(file);
        album.photos.push(photo);
        photos.set(photo.id, photo);
      };
      let top;
      try { top = fs.readdirSync(root, { withFileTypes: true }); } catch { top = []; }
      top.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of top) {
        if (e.isSymbolicLink() || SKIP_DIRS.test(e.name)) continue;
        const p = path.join(root, e.name);
        if (e.isDirectory()) walk(p, 1, (f) => add(e.name, e.name, f));
        else if (e.isFile()) add(path.basename(root), ".", p);
      }
    }
    for (const k of meta.keys()) if (!seen.has(k)) meta.delete(k);
    if (scanned && skipped && skipped !== scanned.skipped) log(`photos folder: skipped ${skipped} file(s) that can't be shown (not JPEG/PNG/GIF/WebP, empty, or too big)`);
    scanned = { at: now(), albums, photos, skipped };
    return scanned;
  }

  function listAlbums() {
    return [...scan().albums.values()]
      .filter((a) => a.photos.length)
      .map((a) => ({ id: a.id, name: a.name, count: a.photos.length, thumb: a.photos[0].id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  const hasAlbum = (id) => scan().albums.has(id);
  const isKnown = (id) => scan().photos.has(id);

  function album(id) {
    const a = scan().albums.get(id);
    return a ? a.photos.map((p) => ({ id: p.id, date: p.date, place: null, portrait: p.portrait })) : [];
  }

  function preview(id) {
    const p = scan().photos.get(id);
    if (!p) return null;
    try { return { body: fs.readFileSync(p.file), type: p.type }; } catch { return null; }
  }

  return { configured, dir: root, listAlbums, hasAlbum, isKnown, album, preview, skipped: () => (scanned ? scanned.skipped : 0) };
}

module.exports = { createFolderPhotos, readImageInfo, uuidOf };
