// Live TV and Video clips: the live-page reader, video ids in feeds, topics.
const test = require("node:test");
const assert = require("node:assert");
const { parseLivePage, createLive } = require("../lib/live");
const { parseFeed } = require("../lib/news");
const { TOPICS, channelId, CHANNEL } = require("../lib/topics");
const { viewNeeds, cleanView } = require("../lib/widgets");

const LIVE = '<link rel="canonical" href="https://www.youtube.com/watch?v=AbCdEfGhIjK"><meta name="title" content="LIVE: Parker &amp; Falls News"> {"isLive":true}';

test("live page: a live video, an upcoming one, and a channel page", () => {
  assert.deepEqual(parseLivePage(LIVE), { video: "AbCdEfGhIjK", title: "LIVE: Parker & Falls News" });
  assert.equal(parseLivePage(LIVE.replace('"isLive":true', '"isUpcoming":true')), null);
  assert.equal(parseLivePage('<link rel="canonical" href="https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa">'), null);
  assert.equal(parseLivePage(""), null);
});

test("live: only real channel ids are asked about; a failure keeps the last answer, marked stale", async () => {
  const asked = [];
  let fail = false, t = 1000;
  const live = createLive({ now: () => t, fetchImpl: async (u) => { asked.push(u); if (fail) throw new TypeError("down"); return new Response(LIVE); } });
  const id = "UCaaaaaaaaaaaaaaaaaaaaaa";
  const a = await live.refresh([id, "javascript:alert(1)", "../../etc"]);
  assert.deepEqual(asked, [`https://www.youtube.com/channel/${id}/live`]);
  assert.equal(a.channels[id].video, "AbCdEfGhIjK");
  assert.equal(await live.refresh([id]), null, "nothing new within 5 minutes");
  fail = true; t += 6 * 60e3;
  const b = await live.refresh([id]);
  assert.equal(b.channels[id].ok, false);
  assert.equal(b.channels[id].stale, true);
  assert.equal(b.channels[id].video, "AbCdEfGhIjK");
});

test("YouTube feeds: video ids, and Shorts marked", () => {
  const xml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Ch</title>
    <entry><yt:videoId>AAAAAAAAAA1</yt:videoId><title>Clip</title><link rel="alternate" href="https://www.youtube.com/watch?v=AAAAAAAAAA1"/><published>2026-12-12T10:00:00Z</published></entry>
    <entry><yt:videoId>AAAAAAAAAA2</yt:videoId><title>Short</title><link rel="alternate" href="https://www.youtube.com/shorts/AAAAAAAAAA2"/></entry></feed>`;
  const f = parseFeed(xml);
  assert.equal(f.items[0].video, "AAAAAAAAAA1");
  assert.equal(f.items[0].short, undefined);
  assert.equal(f.items[1].short, true);
  assert.equal(parseFeed("<rss><channel><item><title>Plain news</title></item></channel></rss>").items[0].video, undefined);
});

test("topics: every channel id is well formed, feeds are https, no duplicates", () => {
  const seen = new Set();
  for (const [key, t] of Object.entries(TOPICS)) {
    assert.ok(t.name, key);
    for (const u of t.feeds) assert.match(u, /^https:\/\//, key);
    for (const [id, name] of t.channels) { assert.match(id, CHANNEL, `${key} ${name}`); assert.ok(!seen.has(id), `${name} twice`); seen.add(id); }
  }
});

test("channel addresses: ids and /channel/ links only", () => {
  assert.equal(channelId("UCparkerFallsLocal00000A"), "UCparkerFallsLocal00000A");
  assert.equal(channelId(" https://www.youtube.com/channel/UCparkerFallsLocal00000A/videos "), "UCparkerFallsLocal00000A");
  for (const bad of ["@parkerfalls", "https://www.youtube.com/@parkerfalls", "UC123", "https://evil.example/channel/UCparkerFallsLocal00000A"]) assert.equal(channelId(bad), "", bad);
});

test("viewNeeds: topics become feeds and live channels; nothing a screen sends", () => {
  const v = cleanView({ widgets: [
    { id: "tv", type: "livetv", x: 0, y: 0, w: 50, h: 50, props: { topics: [{ topic: "science" }], channels: [{ channel: "UCparkerFallsLocal00000A", name: "Local" }] } },
    { id: "c", type: "clips", x: 0, y: 0, w: 50, h: 50, props: { topics: [{ topic: "cooking" }] } },
    { id: "n", type: "news", x: 0, y: 0, w: 50, h: 50, props: { topics: [{ topic: "health" }] } }] });
  const n = viewNeeds(v);
  assert.deepEqual(n.data.sort(), ["live", "news", "topics"]);
  assert.deepEqual(n.live, [...TOPICS.science.channels.map(([id]) => id), "UCparkerFallsLocal00000A"]);
  assert.ok(n.news.includes("https://feeds.npr.org/1128/rss.xml"));
  assert.ok(n.news.includes(`https://www.youtube.com/feeds/videos.xml?channel_id=${TOPICS.cooking.channels[0][0]}`));
});
