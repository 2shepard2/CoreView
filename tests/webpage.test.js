// Web page widget: what Studio may save.
const test = require("node:test");
const assert = require("node:assert");

test("Web page widget: only plain http(s) addresses are kept", () => {
  const { cleanView } = require("../lib/widgets");
  const keep = (url) => cleanView({ widgets: [{ id: "w", type: "webpage", x: 0, y: 0, w: 100, h: 100, props: { url } }] }).widgets[0].props.url;
  assert.equal(keep("https://app.example.com/calendar?view=week"), "https://app.example.com/calendar?view=week");
  assert.equal(keep("  http://tv.local:8080/live  "), "http://tv.local:8080/live");
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "https://user:pw@example.com/", "example.com", "", "https://" + "a".repeat(600) + ".com"]) assert.equal(keep(bad), "", bad);
});
