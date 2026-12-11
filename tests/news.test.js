// Headlines: the feed parser, URL refusal, caching, stale handling and viewNeeds.
const test = require("node:test");
const assert = require("node:assert");
const { createNews, parseFeed, decodeEntities, httpUrl } = require("../lib/news");
const { viewNeeds, cleanView, defaultsFor } = require("../lib/widgets");

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Parker Falls Gazette</title><link>http://x.invalid/</link>
<item><title><![CDATA[Council keeps the <b>pool</b> open & busy]]></title><link>https://x.invalid/1</link><pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>Band wins &amp; heads to finals &#39;26 &#x2019;ok&#x2019;</title><link>https://x.invalid/2</link><dc:date>2026-12-08T08:00:00Z</dc:date></item>
<item><title>No date at all</title></item>
<item><description>No title here</description></item>
</channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Courier</title><link href="http://x.invalid/"/>
<entry><title type="html">Fair draws &lt;i&gt;record&lt;/i&gt; crowds</title><link rel="self" href="http://x.invalid/self"/><link rel="alternate" href="https://x.invalid/a"/><updated>2026-12-08T09:30:00Z</updated></entry>
<entry><title>Bakery opens</title><link href="javascript:alert(1)"/><published>not a date</published></entry></feed>`;

test("RSS: CDATA, entities, tags, dates, missing pieces", () => {
  const f = parseFeed(RSS);
  assert.strictEqual(f.title, "Parker Falls Gazette");
  assert.deepStrictEqual(f.items.map((i) => i.title), ["Council keeps the pool open & busy", "Band wins & heads to finals '26 ’ok’", "No date at all"]);
  assert.strictEqual(f.items[0].at, Date.UTC(2026, 11, 8, 10));
  assert.strictEqual(f.items[0].link, "https://x.invalid/1");
  assert.strictEqual(f.items[1].at, Date.UTC(2026, 11, 8, 8));
  assert.strictEqual(f.items[2].at, null);
  assert.strictEqual(f.items[2].link, "");
});
test("Atom: alternate link, escaped html in titles, bad dates and unsafe links", () => {
  const f = parseFeed(ATOM);
  assert.strictEqual(f.title, "Courier");
  assert.strictEqual(f.items[0].title, "Fair draws record crowds");
  assert.strictEqual(f.items[0].link, "https://x.invalid/a");
  assert.strictEqual(f.items[0].at, Date.UTC(2026, 11, 8, 9, 30));
  assert.strictEqual(f.items[1].link, "");
  assert.strictEqual(f.items[1].at, null);
});
test("garbage, empty and oversized input never throw", () => {
  for (const x of ["", null, undefined, "<<<>>>", "\u0000\u0001", "<html><body>hi</body></html>", "<rss><channel><item><title></title></item>"]) {
    const f = parseFeed(x);
    assert.deepStrictEqual(f.items, []);
  }
  const many = "<rss>" + "<item><title>t</title></item>".repeat(100) + "</rss>";
  assert.strictEqual(parseFeed(many).items.length, 30);
});
test("entities", () => {
  assert.strictEqual(decodeEntities("a &amp; b &#39; &#x2019; &unknown; &#0; &#1114112;"), "a & b ' \u2019 &unknown;  ");
});
test("only http(s) addresses", () => {
  assert.ok(httpUrl("https://a.example/feed"));
  for (const u of ["file:///etc/passwd", "ftp://a.example/x", "javascript:alert(1)", "data:text/xml,<rss/>", "//a.example", "nonsense", ""]) assert.strictEqual(httpUrl(u), "");
});

const rsp = (body, status = 200, headers = {}) => new Response(body, { status, headers });
test("refusal: unsafe addresses are never fetched", async () => {
  const asked = [];
  const news = createNews({ fetchImpl: async (u) => { asked.push(u); return rsp(RSS); } });
  const r = await news.refresh(["file:///etc/passwd", "ftp://a.example/x", "javascript:1"]);
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(r.ok, false);
  for (const f of Object.values(r.feeds)) { assert.strictEqual(f.ok, false); assert.match(f.error, /http/); }
});
test("good fetch, 15 minute cache, then a failure keeps old items marked stale", async () => {
  let t = 1e12, calls = 0, mode = "ok";
  const news = createNews({ now: () => t, fetchImpl: async () => { calls++; return mode === "ok" ? rsp(RSS) : rsp("nope", 503); } });
  const U = "https://a.example/feed";
  let r = await news.refresh([U]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.feeds[U].items.length, 3);
  assert.strictEqual(await news.refresh([U]), null);
  t += 14 * 60e3; await news.refresh([U]); assert.strictEqual(calls, 1);
  mode = "down"; t += 2 * 60e3;
  r = await news.refresh([U]);
  assert.strictEqual(calls, 2);
  assert.strictEqual(r.ok, false); assert.strictEqual(r.feeds[U].stale, true);
  assert.match(r.feeds[U].error, /503/);
  assert.strictEqual(r.feeds[U].items.length, 3);
  t += 60e3; await news.refresh([U]); assert.strictEqual(calls, 2); // failed feeds retry after 2 minutes
  t += 2 * 60e3; mode = "ok"; r = await news.refresh([U]);
  assert.strictEqual(r.ok, true); assert.strictEqual(r.feeds[U].stale, undefined);
});
test("not a feed, too big, timeout, network error", async () => {
  const U = "https://a.example/f";
  const ask = async (fetchImpl) => (await createNews({ fetchImpl }).refresh([U])).feeds[U];
  assert.match((await ask(async () => rsp("<html>hello</html>"))).error, /isn't a news feed/);
  assert.match((await ask(async () => rsp("x".repeat(2 * 1024 * 1024 + 10)))).error, /too big/);
  assert.match((await ask(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: new Error("ECONNREFUSED") }); })).error, /connect/);
});
test("viewNeeds lists only the feed addresses saved in a view; the catalog cleans them", () => {
  const view = cleanView({ widgets: [{ id: "n1", type: "news", x: 0, y: 0, w: 40, h: 50, props: { feeds: [
    { url: " https://a.example/feed ", label: "A" }, { url: "ftp://nope", label: "" }, { url: "", label: "" }, { url: "https://a.example/feed", label: "dup" }] } }] });
  const n = viewNeeds(view);
  assert.deepStrictEqual(n.news, ["https://a.example/feed"]);
  assert.ok(n.data.includes("news"));
  assert.deepStrictEqual(viewNeeds(cleanView({ widgets: [] })).news, []);
  const d = defaultsFor("news");
  assert.strictEqual(d.count, 5); assert.strictEqual(d.seconds, 12); assert.strictEqual(d.maxAgeHours, 48); assert.strictEqual(d.layout, "list");
});
