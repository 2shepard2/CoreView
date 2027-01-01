const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = { CVRender: { util: { el() {} }, register() {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/render-visualizer.js"), "utf8"), ctx);
const colors = (...parts) => {
  const px = [];
  for (const [n, r, g, b] of parts) for (let i = 0; i < n; i++) px.push(r, g, b, 255);
  return JSON.parse(JSON.stringify(ctx.CVRender.util.coverColors(px)));
};
const grey = (c) => Math.max(...c) - Math.min(...c) < 40;

test("cover colours: what stands out wins over what fills the space", () => {
  const [one, two] = colors([800, 120, 128, 136], [200, 216, 80, 28]);
  assert.ok(one[0] > 200 && one[2] < 80, "orange first: " + one);
  assert.ok(two[0] > two[2], "no blue invented: " + two);
});
test("cover colours: black, silver and a speck of colour stay silver", () => {
  assert.ok(colors([700, 6, 5, 5], [290, 182, 173, 173], [10, 220, 30, 30]).every(grey));
  assert.ok(colors([10, 0, 0, 0]).every(grey));
});
test("cover colours: two real colours give both", () => {
  const [one, two] = colors([500, 220, 30, 30], [300, 30, 60, 220], [200, 0, 0, 0]);
  assert.ok(one[0] > one[2] && two[2] > two[0]);
});
