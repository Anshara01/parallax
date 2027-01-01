// Expected values come from the paper or from scripts/verify.cjs rules, which
// were written separately from the planner.
const { test } = require("node:test"),
  assert = require("node:assert/strict");
const S = require("../dist/stage"),
  { Planner, smallestEdits, applyEdits } = require("../dist/planner");
const { verify, rules } = require("../scripts/verify.cjs");
const orbit = require("../data/orbit.json"),
  tide = require("../data/tide.json"),
  model = require("../data/model.json");
const at = (cells, extra = {}) => ({
  cells,
  prior: null,
  tick: 0,
  energy: 0,
  loss: 0,
  fault: false,
  ...extra,
});
const plain = {
  title: "t",
  home: [0, 2, 16],
  blocked: [],
  seal: [9],
  haze: [0, 0, 0, 0],
  cues: [],
};

/** Plain exhaustive search with no memory and no pruning. */
function oracle(score, tick = 0, used = false, cells = score.home) {
  const R = rules(score, model);
  if (tick === R.H) return [0, 0];
  let best = null;
  for (const t of R.targets(cells)) {
    let top = [-1, -1];
    for (const [o, real] of R.outcomes(cells, t, used)) {
      const tail =
        R.possible(cells, real) &&
        !R.violated(tick + 1, cells, real) &&
        oracle(score, tick + 1, used || o >= 0, real);
      if (!tail) {
        top = null;
        break;
      }
      const c = R.price(tick + 1, cells, t, real),
        v = [c[0] + tail[0], c[1] + tail[1]];
      if (v[0] > top[0] || (v[0] === top[0] && v[1] > top[1])) top = v;
    }
    if (
      top &&
      (!best || top[0] < best[0] || (top[0] === best[0] && top[1] < best[1]))
    )
      best = top;
  }
  return best;
}
/** Small random shows from a recorded seed. */
function shows(count, cubes = 2) {
  let seed = 241802;
  const r = (n) => (seed = (seed * 16807) % 2147483647) % n;
  return Array.from({ length: count }, () => {
    const cells = [];
    while (cells.length < cubes + 1) {
      const c = r(18);
      if (!cells.includes(c)) cells.push(c);
    }
    const home = cells.slice(0, cubes),
      s = {
        title: "random",
        home,
        blocked: [cells[cubes]],
        seal: [r(10), 9].filter((v, i, a) => a.indexOf(v) === i),
        haze: [r(26), r(26), r(26), r(26)],
        cues: [],
      };
    // A picture two legal steps from home, so both answers occur.
    let pose = home;
    for (let i = 0; i < 2; i++) {
      const t = rules(s, model).targets(pose);
      pose = t[r(t.length)];
    }
    s.cues.push({ tick: 2, masks: S.project(pose).slice(0, 3) });
    return s;
  });
}

test("a step may not wrap from cell 2 to cell 3", () =>
  assert.equal(
    S.perform(plain, model, at([0, 2, 16]), [0, 3, 16]).legal,
    false,
  ));
test("a step may not wrap from cell 6 to cell 9", () =>
  assert.equal(
    S.perform(plain, model, at([6, 2, 16]), [9, 2, 16]).legal,
    false,
  ));
test("cubes may not exchange places", () =>
  assert.match(
    S.perform(plain, model, at([0, 1, 16]), [1, 0, 16]).reasons[0],
    /exchange/,
  ));
test("a cube may enter a cell vacated on the same beat", () =>
  assert.equal(
    S.perform(plain, model, at([0, 1, 16]), [1, 2, 16]).legal,
    true,
  ));
test("a stall of the leader makes the follower collide", () =>
  assert.match(
    S.perform(plain, model, at([0, 1, 16]), [1, 2, 16], 1).reasons[0],
    /share/,
  ));
test("three cubes may not move together", () =>
  assert.equal(
    S.perform(plain, model, at([0, 2, 16]), [1, 5, 13]).legal,
    false,
  ));
test("a stationary cube cannot stall", () =>
  assert.equal(
    S.perform(plain, model, at([0, 2, 16]), [3, 2, 16], 1).legal,
    false,
  ));
test("only one stall is permitted", () =>
  assert.equal(
    S.perform(plain, model, at([0, 2, 16], { fault: true }), [3, 2, 16], 0)
      .legal,
    false,
  ));
test("a stalled vertical move still draws two units", () => {
  const f = S.perform(plain, model, at([0, 2, 16]), [9, 2, 16], 0).frame;
  assert.deepEqual([f.energy, f.cells[0], f.tick, f.fault], [2, 0, 1, true]);
});
test("a stall changes focus, because fewer cubes moved", () => {
  const a = S.perform(plain, model, at([0, 2, 16]), [3, 2, 16]).frame.loss,
    p = S.probability({ contrast: 60, focus: 80, haze: 0 }, model);
  assert.equal(a, Math.round(1000 * (1 - p)));
});
test("caretaker: the wall keeps the previous shadow", () => {
  const s = { ...plain, seal: [0, 1, 2] },
    r = S.perform(s, model, at([0, 2, 16]), [3, 2, 16]);
  assert.deepEqual(S.wall(r.frame.cells, r.frame.prior).visible, [0, 1, 2, 8]);
  assert.match(r.reasons.join(), /seal/);
  assert.ok(!s.seal.every((p) => S.project([3, 2, 16])[3].includes(p)));
});
test("caretaker: a stall of A leaves no seal", () =>
  assert.deepEqual(
    S.perform(
      { ...plain, seal: [0, 1, 2] },
      model,
      at([0, 2, 16]),
      [3, 2, 16],
      0,
    ).reasons,
    [],
  ));
test("an extra dark pixel breaks a cue", () => {
  const s = {
    ...plain,
    cues: [
      {
        tick: 1,
        masks: [
          [0, 2],
          [0, 5],
          [0, 2, 7],
        ],
      },
    ],
  };
  assert.match(
    S.perform(s, model, at([0, 2, 16]), [0, 2, 16]).reasons.join(),
    /East/,
  );
});
test("the closing pose is required without a closing cue", () =>
  assert.match(
    S.perform(
      plain,
      model,
      at([3, 2, 16], { tick: 3 }),
      [3, 2, 16],
    ).reasons.join(),
    /home/,
  ));
test("identical pictures keep distinct label assignments", () => {
  const p = S.placements(orbit, orbit.cues[0]);
  assert.deepEqual([p.occupied.length, p.labelled.length], [1, 6]);
});
test("score validation reports form, not feasibility", () => {
  assert.deepEqual(S.scoreErrors(orbit), []);
  assert.deepEqual(
    S.scoreErrors({ ...orbit, cues: [{ tick: 1, masks: [[], [5], [0]] }] }),
    [],
  );
  assert.match(S.scoreErrors({ ...orbit, seal: [1, 1] }).join(), /duplicates/);
  assert.match(S.scoreErrors({ ...orbit, home: [0, 4, 2] }).join(), /blocked/);
  assert.match(S.scoreErrors({ ...orbit, mood: 1 }).join(), /unknown/);
});
test("planner equals exhaustive search on 24 seeded shows", () => {
  let won = 0;
  for (const s of shows(24)) {
    const mine = new Planner(s, model).solve()?.value ?? null;
    assert.deepEqual(mine, oracle(s), JSON.stringify(s));
    won += mine ? 1 : 0;
  }
  assert.ok(won > 0 && won < 24, "both verdicts occur: " + won);
});
test("both public scores verify independently", () => {
  for (const s of [orbit, tide])
    assert.equal(
      verify(new Planner(s, model).certificate(), s, model).valid,
      true,
    );
});
test("failure certificate of the matinee verifies", () => {
  const s = structuredClone(orbit);
  s.cues[0].tick = 1;
  const c = new Planner(s, model).certificate();
  assert.equal(c.feasible, false);
  assert.equal(verify(c, s, model).valid, true);
});
test("verifier rejects altered certificates", () => {
  const fresh = () => structuredClone(new Planner(orbit, model).certificate());
  let c = fresh();
  c.value[1]--;
  assert.equal(verify(c, orbit, model).valid, false);
  c = fresh();
  delete c.policy[c.root].next["0"];
  assert.match(verify(c, orbit, model).rejected, /absent/);
  c = fresh();
  c.table[c.root] = null;
  assert.match(verify(c, orbit, model).rejected, /winnable/);
  assert.match(verify(fresh(), tide, model).rejected, /another score/);
});
test("smallest edits match brute force", () => {
  // Damage winnable shows by one or two pixels, then search for the repair.
  let compared = 0;
  const all = [0, 1, 2].flatMap((k) =>
    Array.from({ length: S.SIZES[k] }, (_, p) => [2, k, p]),
  );
  for (const [n, good] of shows(40).entries()) {
    if (compared >= 8 || !oracle(good)) continue;
    const bad = applyEdits(
      good,
      n % 2 ? [all[n % 21]] : [all[n % 21], all[(n + 7) % 21]],
    );
    let brute = oracle(bad) ? [] : null;
    brute ??= all.map((e) => [e]).find((e) => oracle(applyEdits(bad, e)));
    for (let i = 0; !brute && i < all.length; i++)
      for (let j = i + 1; !brute && j < all.length; j++)
        if (oracle(applyEdits(bad, [all[i], all[j]]))) brute = [all[i], all[j]];
    assert.deepEqual(smallestEdits(bad, model).edits, brute);
    if (brute.length) compared++;
  }
  assert.ok(compared >= 4, "repairs compared: " + compared);
});
test("an accepted concession makes the matinee performable", () => {
  const s = structuredClone(orbit);
  s.cues[0].tick = 1;
  const r = smallestEdits(s, model);
  assert.equal(r.edits.length, 6);
  assert.ok(new Planner(r.score, model).solve());
});
test("chasing the next picture can lose a show the policy keeps", () => {
  const s = require("../data/impatient.json"),
    p = new Planner(s, model);
  assert.ok(p.solve());
  assert.ok(p.compareGreedy().failures.length > 0);
});
test("five equal bands: one belongs to the last, empty bands are marked", () => {
  const { assess } = require("../scripts/lighting.cjs");
  const at = (p) =>
    assess({ kind: "constant", w: [p] }, [
      { contrast: 0, focus: 0, haze: 0, visible: 1 },
    ]).bands.map((b) => b.n);
  assert.deepEqual(at(1), [0, 0, 0, 0, 1]);
  assert.deepEqual(at(0.2), [0, 1, 0, 0, 0]);
});
