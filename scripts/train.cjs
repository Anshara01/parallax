// npm run train: fit on sessions 1-75, choose on 76-90, refit on 1-90.
// Sessions 91-140 are not read here. The result is deterministic.
const fs = require("node:fs");
const { pick, mean, fit, assess, dataHash } = require("./lighting.cjs");
const out = process.argv[2] || "data/model.json";
const train = pick(1, 75),
  select = pick(76, 90),
  both = pick(1, 90);
const candidates = [];
for (const kind of ["linear", "quadratic"])
  for (const ridge of [0.1, 1, 10])
    candidates.push({
      kind,
      ridge,
      brier: assess({ kind, w: fit(kind, train, ridge) }, select).brier,
    });
const constant = assess(
  { kind: "constant", w: [mean(train.map((r) => r.visible))] },
  select,
).brier;
candidates.sort((a, b) => a.brier - b.brier);
const best = candidates[0];
const describe = (kind, ridge) => ({
  version: kind + "-r" + ridge + "-" + dataHash.slice(0, 8),
  kind,
  w: fit(kind, both, ridge),
  ridge,
  features:
    kind === "quadratic"
      ? "1,c,f,h,c2,f2,h2,cf,ch,fh with c=contrast/100 f=focus/100 h=haze/25"
      : "1,c,f,h with c=contrast/100 f=focus/100 h=haze/25",
  data: dataHash,
  fitted: "sessions 1-75",
  selected: "sessions 76-90",
  refitted: "sessions 1-90",
  trainingRows: both.length,
  selectionBrier: candidates.find((c) => c.kind === kind && c.ridge === ridge)
    .brier,
});
const model = describe(best.kind, best.ridge);
fs.writeFileSync(out, JSON.stringify(model, null, 2) + "\n");
// The best model of the other family is kept for the two-model comparison.
const other = candidates.find((c) => c.kind !== best.kind);
fs.writeFileSync(
  out.replace(/\.json$/, "-alternative.json"),
  JSON.stringify(describe(other.kind, other.ridge), null, 2) + "\n",
);
console.log(
  JSON.stringify(
    { selection: { constant, candidates }, chosen: model },
    null,
    2,
  ),
);
