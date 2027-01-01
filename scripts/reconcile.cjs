// DATABASE_URL=... node scripts/reconcile.cjs
// Replays every show found in a database, for example a restored backup.
const { Client } = require("pg");
const S = require("../dist/stage");
const { replay } = require("./replay.cjs");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const { rows } = await c.query(
    "SELECT s.id, s.state, s.version, b.body FROM show s JOIN score_sheet b ON b.id = s.score ORDER BY s.id",
  );
  let wrong = 0;
  for (const s of rows) {
    const d = await c.query(
      "SELECT * FROM decision WHERE show = $1 ORDER BY version",
      [s.id],
    );
    const events = d.rows.map((e) => ({
      ...e,
      command: JSON.parse(e.command),
      snapshot: JSON.parse(e.snapshot),
    }));
    const r = replay(events, undefined, JSON.parse(s.body));
    const agrees =
      !r.divergence &&
      events.length === s.version &&
      S.identity(r.state) === S.identity(JSON.parse(s.state));
    if (!agrees) {
      wrong++;
      console.log(s.id, r.divergence || "stored state differs");
    }
  }
  console.log({ shows: rows.length, diverged: wrong });
  await c.end();
  process.exitCode = wrong ? 1 : 0;
})();
