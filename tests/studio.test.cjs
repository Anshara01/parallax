const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { opening, decide, view } = require("../dist/show"),
  {
    score,
    model,
    project,
    coord,
    perform,
    probability,
  } = require("../dist/stage");
const open = { action: "open", version: 0, key: "demo" };
test("front corner", () => assert.deepEqual(coord(0), [0, 0, 0]));
test("far corner", () => assert.deepEqual(coord(17), [2, 2, 1]));
test("one ray", () => assert.deepEqual(project([0, 3])[0], [0]));
test("initial view", () => assert.equal(view(opening()).masks.length, 4));
test("authority", () => assert.throws(() => decide(opening(), open, "critic")));
test("open", () => {
  const s = opening();
  assert.equal(decide(s, open, "director").version, 1);
  assert.equal(s.version, 0);
});
test("stationary beat", () =>
  assert.equal(perform(score, model, opening(), score.home).frame.energy, 0));
test("photometry", () => {
  const p = probability({ contrast: 40, focus: 80, haze: 5 });
  assert.ok(p > 0 && p < 1);
});
