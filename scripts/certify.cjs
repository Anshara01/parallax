// node scripts/certify.cjs data/orbit.json exports/orbit.cert.json [model.json]
const fs = require("node:fs");
const { Planner } = require("../dist/planner");
const { scoreErrors } = require("../dist/stage");
const read = (f) => JSON.parse(fs.readFileSync(f));
const [
  from = "data/orbit.json",
  to = "exports/certificate.json",
  m = "data/model.json",
] = process.argv.slice(2);
const score = read(from);
const errors = scoreErrors(score);
if (errors.length) throw Error(errors.join("; "));
const cert = new Planner(score, read(m)).certificate();
fs.mkdirSync("exports", { recursive: true });
fs.writeFileSync(to, JSON.stringify(cert));
console.log({
  title: score.title,
  feasible: cert.feasible,
  value: cert.value,
  policyStates: Object.keys(cert.policy).length,
  losingStates: Object.keys(cert.losing).length,
  tableStates: Object.keys(cert.table).length,
  file: to,
});
