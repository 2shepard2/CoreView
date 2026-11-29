// Music player: Navidrome library calls, Soulbeet requests and their log.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMusic } = require("../lib/music");
const { viewNeeds, cleanView } = require("../lib/widgets");

const SONG = (id, title, artist) => ({ id, title, artist, album: "Sunny Days", duration: 201, coverArt: `al-${id}` });

function fakeServers({ library = [SONG("s1", "Golden Hour", "Parker Band")], refuse = false } = {}) {
  const calls = [];
  const lib = library;
  const json = (body, headers = {}) => ({ ok: true, status: 200, json: async () => body, headers: new Map(Object.entries(headers)) });
  const sub = (body) => json({ "subsonic-response": { status: "ok", ...body } });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, method: opts.method || "GET", body: opts.body, cookie: opts.headers && opts.headers.Cookie });
    if (u.hostname === "nd") {
      assert.equal(u.searchParams.get("u"), "sam");
      assert.ok(!u.searchParams.has("p"), "never the plain password");
      if (refuse) return json({ "subsonic-response": { status: "failed", error: { code: 40, message: "Wrong username or password" } } });
      const m = u.pathname.replace("/rest/", "");
      if (m === "ping") return sub({});
      if (m === "getPlaylists") return sub({ playlists: { playlist: [{ id: "p1", name: "Road trip", songCount: 12, coverArt: "pl-p1" }] } });
      if (m === "getAlbumList2") return sub({ albumList2: { album: [{ id: "a1", name: "Sunny Days", artist: "Parker Band", songCount: 9, coverArt: "al-a1" }] } });
      if (m === "search3") {
        const q = u.searchParams.get("query").toLowerCase();
        return sub({ searchResult3: { song: lib.filter((s) => s.title.toLowerCase().includes(q)), album: [] } });
      }
      if (m === "getAlbum") return sub({ album: { name: "Sunny Days", artist: "Parker Band", song: lib } });
      return { ok: false, status: 404, headers: new Map() };
    }
    if (u.hostname === "sb") {
      if (u.pathname === "/api/auth/login") return json({ navidrome_status: "Connected" }, { "set-cookie": "auth_token=abc; Path=/; HttpOnly" });
      assert.equal(opts.headers.Cookie, "auth_token=abc");
      if (u.pathname === "/api/metadata/search/track") return json({ provider: "musicbrainz", results: [
        { kind: "Track", id: "mb1", title: "New Song", artist: "Parker Band", album_title: "Next Album", release_date: "2026-01-02" },
        { kind: "Track", id: "mb2", title: "New Song", artist: "Parker Band" },
        { kind: "Album", id: "x", title: "An album" }] });
      if (u.pathname === "/api/folders") return json([{ id: "f1", name: "My Music", path: "/music" }]);
      if (u.pathname === "/api/auto-download") return json({ Accepted: { batch_id: "b1" } });
    }
    return { ok: false, status: 404, headers: new Map() };
  };
  return { fetchImpl, calls, lib };
}

const make = (srv, dir, extra = {}) => createMusic({ navidromeUrl: "http://nd:4533/", soulbeetUrl: "http://sb:9765", username: "sam", readPassword: () => "pw", songSearch: "soulbeet",
  dataDir: dir, fetchImpl: srv.fetchImpl, WebSocketImpl: null, ...extra });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cv-music-"));

test("library: home, search and albums come back in plain shapes", async () => {
  const m = make(fakeServers(), tmp());
  const h = await m.home();
  assert.deepEqual(h.playlists, [{ id: "p1", name: "Road trip", count: 12, cover: "pl-p1" }]);
  assert.equal(h.newest[0].name, "Sunny Days");
  assert.equal(h.canRequest, true);
  const s = await m.search("golden");
  assert.deepEqual(s.songs[0], { id: "s1", title: "Golden Hour", artist: "Parker Band", album: "Sunny Days", secs: 201, cover: "al-s1" });
  assert.equal((await m.albumSongs("a1")).songs.length, 1);
  await assert.rejects(m.albumSongs("../etc"), /Bad id/);
});

test("a refused login says so in words", async () => {
  const m = make(fakeServers({ refuse: true }), tmp());
  await assert.rejects(m.ping(), /refused the login/);
});

test("requests: find, ask, log, then ready once the song is in the library", async () => {
  const srv = fakeServers(), dir = tmp();
  const m = make(srv, dir);
  const f = await m.find("new song");
  assert.equal(f.tracks.length, 1, "duplicates and albums dropped");
  assert.equal(f.tracks[0].year, "2026");
  const r = await m.request(f.tracks[0].key, { screen: "Bedroom" });
  assert.equal(r.status, "searching");
  const dl = srv.calls.find((c) => c.path === "/api/auto-download");
  assert.deepEqual(JSON.parse(dl.body).req.folder_id, "f1");
  assert.equal(JSON.parse(dl.body).req.query.tracks[0].id, "mb1");
  // Asking again while it's on its way doesn't ask twice.
  assert.equal((await m.request(f.tracks[0].key)).id, r.id);
  assert.equal(srv.calls.filter((c) => c.path === "/api/auto-download").length, 1);
  m.onEvent({ AutoDownload: { Downloading: { batch_id: "b1" } } });
  assert.equal(m.requests()[0].status, "waiting"); // queued with a sharer, not moving yet
  srv.lib.push(SONG("s2", "New Song", "Parker Band"));
  await m.checkPending();
  const done = m.requests()[0];
  assert.equal(done.status, "ready");
  assert.equal(done.songId, "s2");
  assert.equal(done.screen, "Bedroom");
  // The log survives a restart.
  assert.equal(make(srv, dir).requests()[0].status, "ready");
  assert.equal(fs.statSync(path.join(dir, "music-requests.json")).mode & 0o777, 0o600);
});

test("requests: no good copy, or already in the library", async () => {
  const srv = fakeServers(), m = make(srv, tmp());
  const f = await m.find("new song");
  await m.request(f.tracks[0].key);
  m.onEvent({ AutoDownload: { FallbackToManual: { batch_id: "b1", best_score: 0.4, results: [] } } });
  assert.equal(m.requests()[0].status, "failed");
  assert.equal(m.requests()[0].note, "Couldn't find a good copy");
  const have = Buffer.from(JSON.stringify({ id: "mb9", title: "Golden Hour", artist: "Parker Band" })).toString("base64url");
  const r = await m.request(have);
  assert.equal(r.status, "ready");
  assert.equal(r.songId, "s1");
  await assert.rejects(m.request("not-a-key"), /Pick a song/);
});

test("no Soulbeet: playing only", async () => {
  const m = createMusic({ navidromeUrl: "http://nd:4533", username: "sam", readPassword: () => "pw", fetchImpl: fakeServers().fetchImpl });
  assert.equal(m.canRequest(), false);
  await assert.rejects(m.find("x"), /aren't set up/);
});

test("catalog: the Music player saves, and its view needs music (requests unless switched off)", () => {
  const v = cleanView({ name: "Room", widgets: [{ type: "music", x: 0, y: 0, w: 50, h: 40, props: {} }] });
  assert.equal(v.widgets[0].props.requests, true);
  assert.equal(viewNeeds(v).music, "request");
  v.widgets[0].props.requests = false;
  assert.equal(viewNeeds(v).music, "play");
  assert.equal(viewNeeds(cleanView({ name: "Empty", widgets: [] })).music, "");
});

test("Apple search: popular matches, plain titles for the downloader, art only from Apple", async () => {
  const srv = fakeServers();
  const apple = async (url, opts) => {
    const u = new URL(url);
    if (u.hostname !== "itunes.apple.com") return srv.fetchImpl(url, opts);
    assert.equal(u.searchParams.get("term"), "get low");
    assert.equal(u.searchParams.get("country"), "US");
    return { ok: true, status: 200, headers: new Map(), json: async () => ({ results: [
      { kind: "song", trackId: 1, trackName: "Get Low (Radio Edit)", artistName: "Party Crew", collectionName: "Crunk Hits", releaseDate: "2003-08-12T07:00:00Z",
        trackTimeMillis: 334000, artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/bb/cc/x.jpg/100x100bb.jpg" },
      { kind: "song", trackId: 2, trackName: "Get Low", artistName: "Party Crew", artworkUrl100: "https://evil.example/x.jpg" },
      { kind: "music-video", trackId: 3, trackName: "Get Low", artistName: "Party Crew" }] }) };
  };
  const m = make({ ...srv, fetchImpl: apple }, tmp(), { songSearch: "itunes" });
  const f = await m.find("get low");
  assert.equal(f.tracks.length, 1, "the clean-title duplicate and the video are dropped");
  assert.equal(f.tracks[0].title, "Get Low (Radio Edit)");
  assert.match(f.tracks[0].art, /^https:\/\/is1-ssl\.mzstatic\.com\//);
  await m.request(f.tracks[0].key, { screen: "Bedroom" });
  const sent = JSON.parse(srv.calls.find((c) => c.path === "/api/auto-download").body).req.query.tracks[0];
  assert.deepEqual(sent, { id: "itunes:1", title: "Get Low", artist: "Party Crew", album_id: null, album_title: "Crunk Hits", release_date: "2003-08-12", duration: "5:34" });
  assert.equal(await m.art("https://evil.example/x.jpg"), null);
});

test("progress from Soulbeet: waiting in line, downloading, adding, failed", async () => {
  const srv = fakeServers(), m = make(srv, tmp());
  const f = await m.find("new song");
  await m.request(f.tracks[0].key);
  const p = (state, extra = {}) => m.onEvent({ Progress: [{ batch_id: "b1", state, percent: 0, ...extra }] });
  p("Queued");
  assert.equal(m.requests()[0].status, "waiting");
  p("InProgress", { percent: 41.6 });
  assert.deepEqual([m.requests()[0].status, m.requests()[0].percent], ["downloading", 42]);
  p("Imported");
  assert.equal(m.requests()[0].status, "adding");
  m.onEvent({ Progress: [{ batch_id: "other", state: "Queued" }] });
  p({ Failed: "peer went away" });
  assert.equal(m.requests()[0].status, "failed");
  assert.equal(m.requests()[0].why, "peer went away");
  m.stop();
});

test("plain titles for the downloader", () => {
  const { plainTitle } = require("../lib/music");
  assert.equal(plainTitle("Get Low (feat. Someone)"), "Get Low");
  assert.equal(plainTitle("Africa - 2018 Remaster"), "Africa");
  assert.equal(plainTitle("Song [Radio Edit]"), "Song");
  assert.equal(plainTitle("(I Can't Get No) Satisfaction"), "(I Can't Get No) Satisfaction");
});
