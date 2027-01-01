import { MigrationInterface, QueryRunner } from "typeorm";
import { identity, models, score } from "./stage";

/** The tables supplied with the starter, so old databases are recognised. */
export class Baseline1767200000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `CREATE TABLE IF NOT EXISTS show (id varchar PRIMARY KEY, state text NOT NULL)`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS decision (
      seq serial PRIMARY KEY, show varchar NOT NULL REFERENCES show(id),
      version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL,
      command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL,
      UNIQUE(show,version), UNIQUE(show,key))`);
  }
  async down() {}
}
/** Adds score revisions, identities, sign-out and protection of the journal. */
export class Scores1767200000001 implements MigrationInterface {
  async up(q: QueryRunner) {
    const id = identity(score);
    await q.query(`CREATE TABLE score_sheet (
      id varchar PRIMARY KEY, parent varchar REFERENCES score_sheet(id),
      body text NOT NULL, edits text NOT NULL, author varchar NOT NULL, "at" varchar NOT NULL)`);
    await q.query(
      `INSERT INTO score_sheet VALUES ($1, NULL, $2, '[]', 'system', $3)`,
      [id, JSON.stringify(score), new Date().toISOString()],
    );
    await q.query(`ALTER TABLE show ADD parent varchar REFERENCES show(id)`);
    await q.query(
      `ALTER TABLE show ADD score varchar REFERENCES score_sheet(id)`,
    );
    await q.query(
      `ALTER TABLE show ADD version integer NOT NULL DEFAULT 0 CHECK (version >= 0)`,
    );
    await q.query(
      `ALTER TABLE decision ADD score varchar REFERENCES score_sheet(id)`,
    );
    await q.query(`ALTER TABLE decision ADD model varchar`);
    // Existing shows keep their journal; the previous pose is worked out from it.
    for (const s of await q.query(`SELECT id, state FROM show`)) {
      let cells = score.home,
        prior: number[] | null = null;
      for (const d of await q.query(
        `SELECT seq, command, snapshot FROM decision WHERE show = $1 ORDER BY version`,
        [s.id],
      )) {
        const snap = JSON.parse(d.snapshot);
        if (JSON.parse(d.command).action === "record") prior = cells;
        cells = snap.cells;
        await q.query(`UPDATE decision SET snapshot = $1 WHERE seq = $2`, [
          JSON.stringify({ ...snap, prior }),
          d.seq,
        ]);
      }
      const state = { ...JSON.parse(s.state), prior };
      await q.query(`UPDATE show SET state = $1, version = $2 WHERE id = $3`, [
        JSON.stringify(state),
        state.version,
        s.id,
      ]);
    }
    await q.query(`UPDATE show SET score = $1`, [id]);
    await q.query(`UPDATE decision SET score = $1, model = $2`, [
      id,
      [...models.keys()].find((k) => k.startsWith("logit-1/")),
    ]);
    await q.query(`ALTER TABLE show ALTER score SET NOT NULL`);
    await q.query(
      `ALTER TABLE decision ALTER score SET NOT NULL, ALTER model SET NOT NULL`,
    );
    await q.query(`ALTER TABLE decision ADD CHECK (version >= 1)`);
    await q.query(
      `ALTER TABLE decision ADD CHECK (actor IN ('director','operator','critic'))`,
    );
    await q.query(
      `CREATE TABLE signed_out (id varchar PRIMARY KEY, until integer NOT NULL)`,
    );
    await q.query(`CREATE FUNCTION keep_history() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'history cannot be changed'; END $$`);
    for (const t of ["decision", "score_sheet"])
      await q.query(`CREATE TRIGGER keep_${t} BEFORE UPDATE OR DELETE ON ${t}
        FOR EACH ROW EXECUTE FUNCTION keep_history()`);
  }
  async down(q: QueryRunner) {
    for (const t of ["decision", "score_sheet"])
      await q.query(`DROP TRIGGER keep_${t} ON ${t}`);
    await q.query(`DROP FUNCTION keep_history`);
    await q.query(`DROP TABLE signed_out`);
    await q.query(`ALTER TABLE decision DROP score, DROP model`);
    await q.query(`ALTER TABLE show DROP score, DROP parent, DROP version`);
    await q.query(`DROP TABLE score_sheet`);
  }
}
