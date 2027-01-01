// node scripts/replay.cjs journal.json [version] [score.json]
// Rebuilds a show from its journal alone and names the first divergence.
const fs = require("node:fs");
const { opening, view, decide, judge } = require("../dist/show");
const S = require("../dist/stage");
function replay(
  events,
  upTo = events.length,
  score = S.score,
  model = S.model,
) {
  if (!Number.isInteger(upTo) || upTo < 0 || upTo > events.length)
    throw Error("Unknown decision");
  const rules = new Map();
  const ruleFor = (e) => {
    const m = S.models.get(e.model) || model;
    if (!rules.has(m)) rules.set(m, judge(score, m));
    return rules.get(m);
  };
  let state = opening(score);
  for (const e of events.slice(0, upTo)) {
    const fail = (why) => ({ divergence: { version: e.version, why }, state });
    if (e.version !== state.version + 1) return fail("unexpected order");
    let next;
    try {
      next = decide(state, e.command, e.actor, ruleFor(e));
    } catch (x) {
      return fail(x.message);
    }
    if (S.identity(next) !== S.identity(e.snapshot))
      return fail("recorded state differs");
    state = next;
  }
  return { divergence: null, state };
}
module.exports = { replay };
if (require.main === module) {
  const [file, at, from] = process.argv.slice(2);
  const score = from ? JSON.parse(fs.readFileSync(from)) : S.score;
  const r = replay(
    JSON.parse(fs.readFileSync(file)),
    at === undefined ? undefined : Number(at),
    score,
  );
  console.log(
    JSON.stringify(
      { divergence: r.divergence, ...view(r.state, score) },
      null,
      2,
    ),
  );
  process.exitCode = r.divergence ? 1 : 0;
}
