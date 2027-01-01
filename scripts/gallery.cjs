// Every pose that satisfies each cue of the selected score.
const { score, placements } = require("../dist/stage");
console.log(
  JSON.stringify(
    score.cues.map((cue) => {
      const p = placements(score, cue);
      return {
        tick: cue.tick,
        placements: p.labelled.length,
        sculptures: p.occupied.length,
        examples: p.labelled.slice(0, 6),
      };
    }),
    null,
    2,
  ),
);
