// node scripts/concession.cjs data/orbit.json [--matinee]
// Smallest set of pixel edits [beat, screen, pixel] that makes a score safe.
const fs = require("node:fs");
const { Planner, smallestEdits } = require("../dist/planner");
const { model, placements } = require("../dist/stage");
const score = JSON.parse(fs.readFileSync(process.argv[2] || "data/orbit.json"));
if (process.argv.includes("--matinee")) score.cues[0].tick = 1;
const p = new Planner(score, model);
const found = smallestEdits(score, model);
console.log(
  JSON.stringify(
    {
      title: score.title,
      cueBeats: score.cues.map((c) => c.tick),
      placements: score.cues.map((c) => {
        const q = placements(score, c);
        return {
          beat: c.tick,
          occupied: q.occupied.length,
          labelled: q.labelled.length,
        };
      }),
      feasibleWithoutStall: p.uninterruptedFeasible(),
      guaranteed: !!p.solve(),
      concession: found,
    },
    null,
    2,
  ),
);
