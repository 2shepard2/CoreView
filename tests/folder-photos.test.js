"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFolderPhotos, readImageInfo, uuidOf } = require("../lib/folder-photos");

// A minimal JPEG: SOI, APP1 Exif (little-endian TIFF: orientation + capture
// date), SOF0 with the pixel size, EOI. Enough for the header reader.
function jpeg({ width = 400, height = 300, orientation = 1, taken = null } = {}) {
  const entries0 = [[0x0112, 3, 1, orientation]];
  const date = taken ? Buffer.from(taken + "\0", "latin1") : null;
  // Layout: 8 header | IFD0 | ExifIFD | date string
  const ifd0Count = entries0.length + (date ? 1 : 0);
  const ifd0Size = 2 + ifd0Count * 12 + 4;
  const exifOff = 8 + ifd0Size, exifSize = date ? 2 + 12 + 4 : 0, dateOff = exifOff + exifSize;
  const t = Buffer.alloc(dateOff + (date ? date.length : 0));
  t.write("II", 0, "latin1"); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4);
  t.writeUInt16LE(ifd0Count, 8);
  let e = 10;
  for (const [tag, type, count, value] of entries0) { t.writeUInt16LE(tag, e); t.writeUInt16LE(type, e + 2); t.writeUInt32LE(count, e + 4); t.writeUInt16LE(value, e + 8); e += 12; }
  if (date) {
    t.writeUInt16LE(0x8769, e); t.writeUInt16LE(4, e + 2); t.writeUInt32LE(1, e + 4); t.writeUInt32LE(exifOff, e + 8);
    t.writeUInt16LE(1, exifOff);
    t.writeUInt16LE(0x9003, exifOff + 2); t.writeUInt16LE(2, exifOff + 4); t.writeUInt32LE(date.length, exifOff + 6); t.writeUInt32LE(dateOff, exifOff + 10);
    date.copy(t, dateOff);
  }
  const app1Body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), t]);
  const app1 = Buffer.alloc(4); app1.writeUInt16BE(0xffe1, 0); app1.writeUInt16BE(app1Body.length + 2, 2);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, app1Body, sof, Buffer.from([0xff, 0xd9])]);
}
function png(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return b;
}
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), "cv-photos-")); }

test("header reader finds size, orientation and capture date", () => {
  assert.deepEqual(readImageInfo(jpeg({ width: 4032, height: 3024, orientation: 6, taken: "2024:07:04 18:30:00" })),
    { width: 4032, height: 3024, orientation: 6, taken: "2024-07-04T18:30:00" });
  assert.deepEqual(readImageInfo(png(800, 1200)), { width: 800, height: 1200, orientation: 1, taken: null });
});

test("header reader shrugs off junk and truncated files", () => {
  for (const b of [Buffer.alloc(0), Buffer.from("not an image"), jpeg().subarray(0, 30), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])]) {
    const info = readImageInfo(b);
    assert.equal(typeof info.width, "number");
    assert.equal(info.orientation >= 1, true);
  }
  assert.equal(readImageInfo(jpeg({ taken: "0000:00:00 00:00:00" })).taken, null);
});

test("subfolders become albums; loose photos form one named after the folder", () => {
  const root = path.join(tmpDir(), "coreview-photos");
  fs.mkdirSync(path.join(root, "Beach Trip", "day 2"), { recursive: true });
  fs.mkdirSync(path.join(root, "Grandparents"));
  fs.writeFileSync(path.join(root, "Beach Trip", "a.jpg"), jpeg({ taken: "2025:06:01 10:00:00" }));
  fs.writeFileSync(path.join(root, "Beach Trip", "day 2", "b.JPEG"), jpeg({ width: 300, height: 400 }));
  fs.writeFileSync(path.join(root, "Grandparents", "c.png"), png(1000, 500));
  fs.writeFileSync(path.join(root, "loose.jpg"), jpeg());
  const f = createFolderPhotos({ dir: root });
  assert.equal(f.configured(), true);
  const albums = f.listAlbums();
  assert.deepEqual(albums.map((a) => [a.name, a.count]), [["Beach Trip", 2], ["coreview-photos", 1], ["Grandparents", 1]]);
  for (const a of albums) assert.match(a.id, /^[0-9a-f-]{36}$/);
  const beach = f.album(albums[0].id);
  assert.equal(beach.length, 2);
  assert.equal(beach[0].date, "2025-06-01T10:00:00");
  assert.equal(beach[1].portrait, true);
  assert.equal(f.hasAlbum(albums[0].id), true);
  const img = f.preview(beach[0].id);
  assert.equal(img.type, "image/jpeg");
  assert.ok(img.body.length > 20);
});

test("camera-rotated photos count as portrait; ids are stable", () => {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, "Kids"));
  fs.writeFileSync(path.join(root, "Kids", "x.jpg"), jpeg({ width: 4032, height: 3024, orientation: 6 }));
  const a = createFolderPhotos({ dir: root }), b = createFolderPhotos({ dir: root });
  const [album] = a.listAlbums();
  assert.equal(a.album(album.id)[0].portrait, true);
  assert.equal(b.listAlbums()[0].id, album.id);
  assert.equal(b.album(album.id)[0].id, a.album(album.id)[0].id);
  assert.equal(album.id, uuidOf("album:Kids"));
});

test("skips what screens can't show, hidden and NAS folders, and symlinks", () => {
  const root = tmpDir(), outside = tmpDir();
  fs.mkdirSync(path.join(root, "Album"));
  fs.mkdirSync(path.join(root, ".hidden")); fs.writeFileSync(path.join(root, ".hidden", "h.jpg"), jpeg());
  fs.mkdirSync(path.join(root, "@eaDir")); fs.writeFileSync(path.join(root, "@eaDir", "s.jpg"), jpeg());
  fs.writeFileSync(path.join(root, "Album", "ok.jpg"), jpeg());
  fs.writeFileSync(path.join(root, "Album", "phone.HEIC"), "heic");
  fs.writeFileSync(path.join(root, "Album", "clip.mp4"), "video");
  fs.writeFileSync(path.join(root, "Album", "empty.jpg"), "");
  fs.writeFileSync(path.join(outside, "secret.jpg"), jpeg());
  fs.symlinkSync(path.join(outside, "secret.jpg"), path.join(root, "Album", "link.jpg"));
  fs.symlinkSync(outside, path.join(root, "Linked"));
  const f = createFolderPhotos({ dir: root });
  assert.deepEqual(f.listAlbums().map((a) => [a.name, a.count]), [["Album", 1]]);
  assert.equal(f.skipped(), 3);
});

test("unknown ids resolve to nothing; a missing folder is simply not configured", () => {
  const f = createFolderPhotos({ dir: path.join(tmpDir(), "nope") });
  assert.equal(f.configured(), false);
  assert.deepEqual(f.listAlbums(), []);
  assert.deepEqual(f.album(uuidOf("album:x")), []);
  assert.equal(f.preview(uuidOf("photo:../../etc/passwd")), null);
  assert.equal(createFolderPhotos({}).configured(), false);
});

test("new photos appear after the rescan interval", () => {
  const root = tmpDir();
  let t = 1000;
  const f = createFolderPhotos({ dir: root, now: () => t });
  fs.mkdirSync(path.join(root, "A"));
  fs.writeFileSync(path.join(root, "A", "1.jpg"), jpeg());
  assert.equal(f.listAlbums()[0].count, 1);
  fs.writeFileSync(path.join(root, "A", "2.jpg"), jpeg());
  assert.equal(f.listAlbums()[0].count, 1);
  t += 61 * 1000;
  assert.equal(f.listAlbums()[0].count, 2);
});
