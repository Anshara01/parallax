// npm run evaluate: final figures on sessions 91-140 only.
const fs = require("node:fs");
const { pick, mean, fit, assess } = require("./lighting.cjs");
const { probability } = require("../dist/stage");
const chosen = JSON.parse(
  fs.readFileSync(process.argv[2] || "data/model.json"),
);
const other = JSON.parse(fs.readFileSync("data/model-alternative.json"));
const fixed = [chosen, other];
const final = pick(91, 140);
const constant = {
  kind: "constant",
  version: "constant",
  w: [mean(pick(1, 90).map((r) => r.visible))],
};
const sessions = [];
for (let b = 91; b <= 140; b++)
  sessions.push({ session: b, brier: assess(chosen, pick(b, b)).brier });
sessions.sort((a, b) => b.brier - a.brier);
const poor = pick(sessions[0].session, sessions[0].session);
const report = {
  evaluation: "sessions 91-140",
  models: Object.fromEntries(
    [constant, ...fixed].map((m) => [m.version, assess(m, final)]),
  ),
  poorSession: {
    ...sessions[0],
    meanPredicted: mean(poor.map((r) => probability(r, chosen))),
    observed: mean(poor.map((r) => r.visible)),
    worstRows: poor
      .map((r) => ({ ...r, predicted: probability(r, chosen) }))
      .sort(
        (a, b) =>
          Math.abs(b.visible - b.predicted) - Math.abs(a.visible - a.predicted),
      )
      .slice(0, 4),
  },
};
fs.mkdirSync("exports", { recursive: true });
fs.writeFileSync("exports/evaluation.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
