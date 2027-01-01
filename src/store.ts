// The only file that touches PostgreSQL and Redis.
import { DataSource, EntityManager } from "typeorm";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Counter } from "prom-client";
import { Decision, ScoreSheet, Show, SignedOut } from "./entities";
import { Baseline1767200000000, Scores1767200000001 } from "./migrations";
import {
  Command,
  Judge,
  State,
  checkPayload,
  decide,
  judge,
  opening,
  view,
} from "./show";
import {
  Score,
  identity,
  model,
  models,
  nameOf,
  perform,
  score,
} from "./stage";
import { applyEdits, Edit, less, Pair } from "./planner";
import { plan } from "./worker";

const url = process.env.DATABASE_URL;
const common = {
  entities: [Show, Decision, ScoreSheet, SignedOut],
  migrations: [Baseline1767200000000, Scores1767200000001],
};
export const db = new DataSource(
  url
    ? {
        type: "postgres",
        url,
        ...common,
        extra: { max: 20, connectionTimeoutMillis: 3000 },
      }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "parallax.sqlite",
        autoSave: true,
        ...common,
        synchronize: true,
      },
);
const hits = new Counter({
  name: "parallax_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "parallax_decisions_total",
  help: "Accepted decisions",
  labelNames: ["action"],
});
const cache = process.env.REDIS_URL
  ? createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 1000,
        reconnectStrategy: (n) => Math.min(n * 200, 3000),
      },
    })
  : null;
cache?.on("error", () => {}); // reads fall back to PostgreSQL; see metrics

export const modelId = nameOf(model);
const defaultScore = identity(score);
const now = () => new Date().toISOString();

export async function init() {
  await db.initialize();
  if (url && (await db.showMigrations()))
    throw new Error(
      "Database is behind this release: run node dist/migrate.js",
    );
  const sheets = db.getRepository(ScoreSheet);
  if (!(await sheets.findOneBy({ id: defaultScore })))
    await sheets
      .insert({
        id: defaultScore,
        parent: null,
        body: score,
        edits: [],
        author: "system",
        at: now(),
      })
      .catch(async (e) => {
        // The other replica may have added it first.
        if (!(await sheets.findOneBy({ id: defaultScore }))) throw e;
      });
  if (cache) void cache.connect().catch(() => {});
}

const canonical = (c: Command) =>
  JSON.stringify([
    c.key,
    c.version,
    c.action,
    c.target ?? null,
    c.stall ?? null,
  ]);

@Injectable()
export class Ledger {
  private tail: Promise<unknown> = Promise.resolve();
  private scores = new Map<string, Score>(); // immutable rows, safe to keep

  async scoreOf(id: string): Promise<Score> {
    const known = this.scores.get(id);
    if (known) return known;
    const row = await db.getRepository(ScoreSheet).findOneBy({ id });
    if (!row) throw new NotFoundException("Unknown score");
    this.scores.set(id, row.body);
    return row.body;
  }
  sheets() {
    return db
      .getRepository(ScoreSheet)
      .find({ order: { at: "ASC" }, take: 100 });
  }
  shows() {
    return db.getRepository(Show).find({
      select: { id: true, parent: true, score: true, version: true },
      order: { id: "ASC" },
      take: 200,
    });
  }
  events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { show: id }, order: { version: "ASC" } });
  }
  /**
   * The current version always comes from PostgreSQL, so an acknowledged
   * decision is never hidden. Redis holds views that can no longer change:
   * key view:<show>:<version>:<score>, kept for five minutes.
   */
  async read(id: string, cut?: number) {
    const row = await db.getRepository(Show).findOne({
      where: { id },
      select: { id: true, version: true, score: true, parent: true },
    });
    const latest = row?.version ?? 0,
      n = cut ?? latest,
      scoreId = row?.score ?? defaultScore;
    if (!Number.isInteger(n) || n < 0 || n > latest)
      throw new BadRequestException("Unknown version");
    const k = ["view", id, n, scoreId].join(":");
    if (cache?.isReady) {
      const text = await cache.get(k).catch(() => null);
      if (text) {
        hits.inc({ result: "hit" });
        return { ...JSON.parse(text), latest };
      }
      hits.inc({ result: "miss" });
    } else if (cache) hits.inc({ result: "unavailable" });
    const body = await this.scoreOf(scoreId);
    const state = n
      ? (
          await db
            .getRepository(Decision)
            .findOneByOrFail({ show: id, version: n })
        ).snapshot
      : opening(body);
    const data = {
      ...view(state, body),
      score: scoreId,
      parent: row?.parent ?? null,
    };
    if (cache?.isReady)
      await cache.set(k, JSON.stringify(data), { EX: 300 }).catch(() => null);
    return { ...data, latest };
  }

  /**
   * One accepted command, its state, its journal row and the reply commit
   * together. Lock order: show name (advisory), then the show row.
   */
  async apply(id: string, c: Command, actor: string) {
    checkPayload(c);
    // Plan outside the transaction. The answer belongs to one version, and a
    // stored version never changes, so the version check below keeps it valid.
    const rule = await this.verdict(id, c);
    const op = this.exclusive(id, async (m) => {
      const journal = m.getRepository(Decision);
      const prev = await journal.findOneBy({ show: id, key: c.key });
      const row = await m.getRepository(Show).findOne({
        where: { id },
        ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
      });
      const scoreId = row?.score ?? defaultScore;
      if (prev) {
        if (prev.actor !== actor || canonical(prev.command) !== canonical(c))
          throw new ConflictException("Key already used for another command");
        return { state: prev.snapshot, scoreId, replayed: true };
      }
      const before = row?.state ?? opening(rule.score);
      const state = decide(before, c, actor, rule);
      if (c.action === "publish") await this.audit(id, m, before);
      await m.getRepository(Show).save({
        id,
        parent: row?.parent ?? null,
        score: scoreId,
        version: state.version,
        state,
      });
      await journal.insert({
        show: id,
        version: state.version,
        key: c.key,
        actor,
        command: c,
        snapshot: state,
        score: scoreId,
        model: modelId,
        at: now(),
      });
      return { state, scoreId, replayed: false };
    });
    const { state, scoreId, replayed } = await op;
    if (!replayed) commits.inc({ action: c.action });
    return { ...view(state, rule.score), score: scoreId, replayed };
  }
  private async verdict(id: string, c: Command): Promise<Judge> {
    const row = await db.getRepository(Show).findOneBy({ id });
    const body = await this.scoreOf(row?.score ?? defaultScore);
    const s = row?.state ?? opening(body);
    let solvable = true,
      admissible = true;
    if (c.version === s.version) {
      if (c.action === "open")
        solvable = await plan({ op: "solvable", score: body, model });
      // Motion is checked first by decide, so only ask about possible targets.
      if (
        c.action === "queue" &&
        s.phase === "Live" &&
        perform(body, model, s, c.target!).legal
      )
        admissible = await plan({
          op: "admissible",
          score: body,
          model,
          spot: s,
          target: c.target,
        });
    }
    return {
      score: body,
      model,
      solvable: () => solvable,
      admissible: () => admissible,
    };
  }
  private exclusive<T>(
    id: string,
    fn: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (url)
      return db
        .transaction(async (m) => {
          await m.query("SET LOCAL lock_timeout = '3s'");
          // Works even when the show has no row yet. Other shows use other locks.
          await m.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            [id],
          );
          return fn(m);
        })
        .catch((e) => {
          if (e.code === "55P03")
            throw new ServiceUnavailableException(
              "The show is busy, retry with the same key",
            );
          throw e;
        });
    const run = this.tail.then(() => db.transaction(fn));
    this.tail = run.catch(() => {});
    return run;
  }

  /** Replays the journal from the opening and compares it with what is stored. */
  async audit(id: string, m: EntityManager = db.manager, stored?: State) {
    const row = await m.getRepository(Show).findOneBy({ id });
    const body = await this.scoreOf(row?.score ?? defaultScore);
    const rows = await m
      .getRepository(Decision)
      .find({ where: { show: id }, order: { version: "ASC" } });
    const rules = new Map<string, Judge>();
    let s = opening(body);
    for (const e of rows) {
      let next: State | null = null,
        reason = "";
      try {
        // An older decision is checked with the model that priced it.
        const used = models.get(e.model);
        if (!used)
          throw new Error("model " + e.model + " is not in this release");
        if (!rules.has(e.model)) rules.set(e.model, judge(body, used));
        next = decide(s, e.command, e.actor, rules.get(e.model));
      } catch (x) {
        reason = (x as Error).message;
      }
      if (!next || identity(next) !== identity(e.snapshot))
        throw new ConflictException(
          "Journal diverges at version " +
            e.version +
            (reason && ": " + reason),
        );
      s = next;
    }
    const final = stored ?? row?.state ?? opening(body);
    if (identity(s) !== identity(final))
      throw new ConflictException("Stored state differs from the journal");
    return { state: s, rows, body };
  }
  /** Evidence for the critic's report. */
  async review(id: string) {
    const { state, rows, body } = await this.audit(id);
    const best = await plan<{ guaranteed: Pair | null }>({
      op: "report",
      score: body,
      model,
    });
    const deviations: {
      beat: number;
      chosen: number[];
      preferred: number[];
    }[] = [];
    let at = opening(body);
    for (const e of rows) {
      if (e.command.action === "queue") {
        const r = await plan<{ target: number[] }>({
          op: "report",
          score: body,
          model,
          spot: at,
        });
        if (r.target.join() !== e.command.target!.join())
          deviations.push({
            beat: at.tick + 1,
            chosen: e.command.target!,
            preferred: r.target,
          });
      }
      at = e.snapshot;
    }
    const total: Pair = [state.energy, state.loss];
    return {
      show: id,
      score: body,
      scoreId: identity(body),
      model: modelId,
      phase: state.phase,
      version: state.version,
      journal: "replayed without divergence",
      total,
      guaranteed: best.guaranteed,
      withinGuarantee: !!best.guaranteed && !less(best.guaranteed, total),
      performance: deviations.length ? "valid alternative" : "preferred policy",
      deviations,
      beats: rows
        .filter((e) => e.command.action === "record")
        .map((e) => ({
          beat: e.snapshot.tick,
          version: e.version,
          outcome: e.command.stall,
          cells: e.snapshot.cells,
          energy: e.snapshot.energy,
          loss: e.snapshot.loss,
        })),
    };
  }

  /** Stores a score revision and a new unopened show that uses it. */
  async prepare(
    body: Score,
    name: string,
    actor: string,
    from?: { show: string; score: string; edits: Edit[] },
  ) {
    const id = identity(body);
    await this.exclusive(name, async (m) => {
      if (await m.getRepository(Show).findOneBy({ id: name }))
        throw new ConflictException("That show name is taken");
      const sheets = m.getRepository(ScoreSheet);
      if (!(await sheets.findOneBy({ id })))
        await sheets.insert({
          id,
          parent: from?.score ?? null,
          body,
          edits: from?.edits ?? [],
          author: actor,
          at: now(),
        });
      const parent =
        from && (await m.getRepository(Show).findOneBy({ id: from.show }))
          ? from.show
          : null;
      await m.getRepository(Show).insert({
        id: name,
        parent,
        score: id,
        version: 0,
        state: opening(body),
      });
    });
    return { show: name, score: id, parent: from?.show ?? null };
  }
  async accept(id: string, name: string, actor: string) {
    const s = await this.read(id);
    const body = await this.scoreOf(s.score);
    const found = await plan<{ edits: Edit[] | null; reason: string | null }>({
      op: "concession",
      score: body,
      model,
    });
    if (!found.edits) throw new ConflictException(found.reason);
    if (!found.edits.length)
      throw new ConflictException("The score needs no concession");
    return {
      ...(await this.prepare(applyEdits(body, found.edits), name, actor, {
        show: id,
        score: s.score,
        edits: found.edits,
      })),
      edits: found.edits,
    };
  }

  async signOut(id: string, until: number) {
    await db.getRepository(SignedOut).save({ id, until });
  }
  async isSignedOut(id: string) {
    return !!(await db.getRepository(SignedOut).findOneBy({ id }));
  }
}
