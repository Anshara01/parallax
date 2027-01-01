// The comparisons the paper asks for, written to evidence/cases.json.
const fs = require("node:fs");
const S = require("../dist/stage"),
  { Planner, smallestEdits } = require("../dist/planner");
const { verify } = require("./verify.cjs");
const read = (f) => JSON.parse(fs.readFileSync("data/" + f + ".json"));
const orbit = read("orbit"),
  tide = read("tide"),
  model = read("model"),
  other = read("model-alternative");
const arrays = (f) =>
  read(f)
    .filter((r) => r.action === "queue")
    .map((r) => r.target);
const stalls = (f) =>
  read(f)
    .filter((r) => r.action === "record")
    .map((r) => r.stall);
function play(score, targets, outcomes) {
  const rows = [];
  let at = S.start(score);
  for (const [i, t] of targets.entries()) {
    const r = S.perform(score, model, at, t, outcomes[i]);
    rows.push({
      beat: i + 1,
      target: t,
      outcome: outcomes[i],
      cells: r.frame?.cells,
      energy: r.frame?.energy,
      loss: r.frame?.loss,
      fault: r.frame?.fault,
      reasons: r.reasons,
    });
    if (!r.frame || r.reasons.length) break;
    at = r.frame;
  }
  return rows;
}
// 1. The Ferryman as recorded, against the same targets without a stall.
const recorded = play(tide, arrays("encore"), stalls("encore")),
  clear = play(
    tide,
    arrays("encore"),
    arrays("encore").map(() => -1),
  );
const differs = recorded.find(
  (r, i) => r.cells.join() !== clear[i].cells.join(),
);
const returns = recorded.find(
  (r, i) => r.beat > differs.beat && r.cells.join() === clear[i].cells.join(),
);
const planT = new Planner(tide, model);
const after = (r) =>
  planT.choices({ tick: r.beat, cells: r.cells, fault: r.fault });
const ferryman = {
  recorded,
  clear,
  firstDivergence: differs.beat,
  firstReturn: returns.beat,
  continuationsAtReturn: {
    recorded: after(returns),
    clear: after(clear[returns.beat - 1]),
  },
  targetsRefusedLive: recorded
    .map((r, i) => ({
      beat: r.beat,
      at: i
        ? {
            tick: i,
            cells: recorded[i - 1].cells,
            fault: recorded[i - 1].fault,
          }
        : { tick: 0, cells: tide.home, fault: false },
      t: r.target,
    }))
    .filter((x) => !planT.admissible(x.at, x.t))
    .map((x) => x.beat),
};
// 2. A fixed list of targets against a policy that may adapt.
function fixedAgainstPolicy(score, file) {
  const fixed = arrays(file),
    p = new Planner(score, model),
    ends = [];
  let first = null;
  const walk = (at, name) => {
    if (at.tick === fixed.length)
      return ends.push({
        stall: name,
        result: "success",
        pair: [at.energy, at.loss],
      });
    const n = p.solve(at),
      t = fixed[at.tick];
    if (
      n &&
      n.target.join() !== t.join() &&
      (!first || at.tick < first.beat - 1)
    )
      first = { beat: at.tick + 1, stall: name, fixed: t, policy: n.target };
    const moving = t.map((_, i) => i).filter((i) => t[i] !== at.cells[i]);
    for (const o of [-1, ...(at.fault ? [] : moving)]) {
      const r = S.perform(score, model, at, t, o),
        label = o < 0 ? name : S.label(o) + " at beat " + (at.tick + 1);
      if (!r.frame || r.reasons.length)
        ends.push({
          stall: label,
          result: r.reasons.join("; "),
          beat: at.tick + 1,
        });
      else walk(r.frame, label);
    }
  };
  walk(S.start(score), "none");
  return { endings: ends, earliestDifference: first };
}
// 3. The Matinee, and one changed pixel in the Ferryman.
const matinee = structuredClone(orbit);
matinee.cues[0].tick = 1;
const changed = structuredClone(tide);
changed.cues[1].masks[0] = [3, 4];
const study = (s) => {
  const p = new Planner(s, model),
    c = p.certificate(),
    e = smallestEdits(s, model);
  return {
    placements: s.cues.map((q) => {
      const x = S.placements(s, q);
      return {
        beat: q.tick,
        occupied: x.occupied.length,
        labelled: x.labelled.length,
      };
    }),
    withoutStall: p.uninterruptedFeasible(),
    guaranteed: c.feasible,
    value: c.value,
    verifier: verify(c, s, model),
    edits: e.edits,
    reason: e.reason,
    revisedValue: e.score ? new Planner(e.score, model).solve()?.value : null,
  };
};
// 4. A tampered certificate.
const bad = new Planner(orbit, model).certificate();
const before = structuredClone(bad.policy[bad.root]);
bad.policy[bad.root].value[1] -= 100;
// 5. Two lighting models on a frozen score.
const lights = {};
for (const [name, s] of [
  ["The Twins", orbit],
  ["The Ferryman", tide],
])
  lights[name] = [model, other].map((m) => {
    const r = new Planner(s, m).report();
    return {
      model: S.nameOf(m),
      target: r.target,
      guaranteed: r.guaranteed,
      uninterruptedTargets: r.uninterrupted.map((x) => x.target.join(",")),
      states: r.states,
      milliseconds: r.milliseconds,
    };
  });
const result = {
  ferryman,
  fixedTwins: fixedAgainstPolicy(orbit, "premiere"),
  fixedFerryman: fixedAgainstPolicy(tide, "encore"),
  twins: study(orbit),
  ferrymanScore: study(tide),
  matinee: study(matinee),
  ferrymanOnePixel: {
    change: "beat 4, East, pixel 3 added",
    score: changed,
    ...study(changed),
  },
  tampered: {
    entry: bad.root,
    original: before,
    alteredLoss: bad.policy[bad.root].value,
    verifier: verify(bad, orbit, model),
  },
  lights,
  impatient: new Planner(read("impatient"), model).compareGreedy(),
};
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/cases.json", JSON.stringify(result, null, 1));
for (const [n, s] of [
  ["matinee", matinee],
  ["ferryman-one-pixel", changed],
])
  fs.writeFileSync("evidence/" + n + ".json", JSON.stringify(s, null, 1));
module.exports = result;
