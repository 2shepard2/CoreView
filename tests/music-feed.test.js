const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { createMusicFeed } = require("../lib/music-feed");
const { viewNeeds, cleanView } = require("../lib/widgets");

const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error("timed out"); };
async function fake(t) {
  const conns = [];
  const srv = http.createServer((req, res) => {
    if (req.url === "/feed") { res.writeHead(200); res.flushHeaders(); conns.push(res); return; }
    if (req.url.startsWith("/art/")) { res.writeHead(200, { "Content-Type": req.url.endsWith("b") ? "text/html" : "image/png" }); return res.end("x"); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const got = [], feed = createMusicFeed({ url: `http://127.0.0.1:${srv.address().port}/`, retryMs: 20 });
  feed.on("message", (m) => got.push(m));
  feed.start();
  t.after(() => { feed.stop(); srv.closeAllConnections(); srv.close(); });
  await until(() => conns.length);
  return { conns, got, feed, send: (o) => conns[conns.length - 1].write(typeof o === "string" ? o : JSON.stringify(o) + "\n") };
}
const art = "a".repeat(24);
const playing = { connected: true, playing: true, track: { title: "Song", artist: "Band", art, at: 1 }, colors: { primary: [1, 2, 999], accent: "no" } };

test("music feed: state, frames split across packets, junk dropped, clear", async (t) => {
  const f = await fake(t), at = Date.now() + 1000;
  f.send({ state: playing });
  const line = JSON.stringify({ frames: [[at, 300, [1, -5, 400]], ["x"], null], hits: [[at, 90, 1], []] }) + "\n";
  f.send(line.slice(0, 20)); await new Promise((r) => setTimeout(r, 20)); f.send(line.slice(20));
  f.send("not json\n");
  await until(() => f.got.length >= 2);
  assert.deepEqual(f.got[0].state.colors, { primary: [1, 2, 255], accent: null, light: null, dark: null });
  assert.deepEqual(f.got[1], { frames: [[at, 255, [1, 0, 255]]], hits: [[at, 90, 1]] });
  assert.equal(f.feed.snapshot().frames.length, 1);
  f.send({ clear: true });
  await until(() => f.got.length >= 3);
  assert.equal(f.feed.snapshot().frames.length, 0);
});

test("music feed: a lost connection says so, then recovers", async (t) => {
  const f = await fake(t);
  f.send({ state: playing });
  await until(() => f.feed.snapshot().state.ok);
  f.conns[0].destroy();
  await until(() => !f.feed.snapshot().state.ok);
  assert.equal(f.feed.snapshot().state.track, null);
  await until(() => f.conns.length > 1);
  f.send({ state: playing });
  await until(() => f.feed.snapshot().state.ok);
});

test("music feed: covers only for the current song, only images", async (t) => {
  const f = await fake(t);
  assert.equal(await f.feed.art(art), null);
  f.send({ state: playing });
  await until(() => f.feed.snapshot().state.ok);
  assert.equal((await f.feed.art(art)).status, 200);
  assert.equal(await f.feed.art("c".repeat(24)), null);
  assert.equal(await f.feed.art("../feed"), null);
  f.send({ state: { ...playing, track: { ...playing.track, art: "b".repeat(24) } } });
  await until(() => f.feed.snapshot().state.track.art[0] === "b");
  assert.equal(await f.feed.art("b".repeat(24)), null);
});

test("viewNeeds: only a view with a visualizer gets music data", () => {
  const v = (type) => cleanView({ name: "x", aspect: { w: 16, h: 9 }, widgets: [{ id: "a", type, x: 0, y: 0, w: 100, h: 100, props: {} }] });
  assert.equal(viewNeeds(v("visualizer")).viz, true);
  assert.equal(viewNeeds(v("clock")).viz, false);
  assert.equal(viewNeeds(null).viz, false);
});
