// Exact planning against every permitted stall, with the evidence to prove it.
import {
  Model,
  Position,
  Score,
  beatLoss,
  coord,
  energyOf,
  identity,
  label,
  motionFault,
  obligations,
  probability,
  project,
  placements,
  start,
  SIZES,
} from "./stage";

export type Pair = [number, number]; // energy first, then loss
export const less = (a: Pair, b: Pair) =>
  a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
type Node = { value: Pair; target: number[] } | null; // null is a losing state
type Spot = Pick<Position, "cells" | "tick" | "fault">;
type Pose = { cells: number[]; picture: number; wall: number };
type Move = { target: number[]; to: Pose; energy: number; stalls: Stall[] };
type Stall = { cube: number; to: Pose | null }; // null is a collision

const bits = (a: number[]) => a.reduce((n, p) => n | (1 << p), 0);
const picture = (m: number[][]) =>
  bits(m[0]) | (bits(m[1]) << 6) | (bits(m[2]) << 12);
const ones = (n: number) => {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
};
const distance = (a: number, b: number) => {
  const p = coord(a),
    q = coord(b);
  return p.reduce((n, v, i) => n + Math.abs(v - q[i]), 0);
};

export class Planner {
  readonly H: number;
  private seal: number;
  private cue: number[];
  private poses = new Map<string, Pose>();
  private moveCache = new Map<Pose, Move[]>();
  private memo = new Map<string, Node>();
  private lossCache = new Map<number, number>();
  constructor(
    readonly score: Score,
    readonly model: Model,
  ) {
    this.H = score.haze.length;
    this.seal = bits(score.seal);
    this.cue = Array(this.H + 1).fill(-1);
    for (const c of score.cues) this.cue[c.tick] = picture(c.masks);
  }
  get states() {
    return this.memo.size;
  }
  pose(cells: number[]): Pose {
    const k = cells.join();
    let p = this.poses.get(k);
    if (!p) {
      const m = project(cells);
      p = { cells, picture: picture(m), wall: bits(m[3]) };
      this.poses.set(k, p);
    }
    return p;
  }
  /** Every geometrically possible target, in target order. */
  moves(from: Pose): Move[] {
    const known = this.moveCache.get(from);
    if (known) return known;
    const out: Move[] = [];
    const visit = (a: number[], n: number) => {
      const i = a.length;
      if (i === from.cells.length) {
        if (motionFault(this.score, from.cells, a)) return;
        const stalls = a
          .map((_, c) => c)
          .filter((c) => a[c] !== from.cells[c])
          .map((cube) => {
            const real = a.map((c, k) => (k === cube ? from.cells[k] : c));
            const bad = motionFault(this.score, from.cells, real);
            return { cube, to: bad ? null : this.pose(real) };
          });
        out.push({
          target: a,
          to: this.pose(a),
          energy: energyOf(from.cells, a),
          stalls,
        });
        return;
      }
      for (const d of n === 2 ? [0] : [-9, -3, -1, 0, 1, 3, 9]) {
        const c = from.cells[i] + d;
        if (c < 0 || c > 17 || this.score.blocked.includes(c)) continue;
        if (d && distance(c, from.cells[i]) !== 1) continue;
        visit([...a, c], n + (d ? 1 : 0));
      }
    };
    visit([], 0);
    this.moveCache.set(from, out);
    return out;
  }
  private broken(tick: number, from: Pose, to: Pose) {
    return (
      ((from.wall | to.wall) & this.seal) === this.seal ||
      (this.cue[tick] >= 0 && this.cue[tick] !== to.picture) ||
      (tick === this.H && to.cells.some((c, i) => c !== this.score.home[i]))
    );
  }
  private loss(tick: number, from: Pose, to: Pose) {
    const moved = to.cells.filter((c, i) => c !== from.cells[i]).length;
    const k = tick * 100 + ones(to.wall) * 10 + moved;
    let v = this.lossCache.get(k);
    if (v === undefined) {
      v = beatLoss(
        probability(
          {
            contrast: 20 * ones(to.wall),
            focus: 100 - 20 * moved,
            haze: this.score.haze[tick - 1],
          },
          this.model,
        ),
      );
      this.lossCache.set(k, v);
    }
    return v;
  }
  /** Too far from home to return in time, whatever is instructed. */
  private stranded(tick: number, p: Pose) {
    const left = this.H - tick;
    let sum = 0;
    for (let i = 0; i < p.cells.length; i++) {
      const d = distance(p.cells[i], this.score.home[i]);
      if (d > left) return true;
      sum += d;
    }
    return sum > 2 * left;
  }
  key = (tick: number, fault: boolean, p: Pose) =>
    tick + "|" + (fault ? 1 : 0) + "|" + p.cells.join();

  /** Worst pair of one instruction over all outcomes, or null if any loses. */
  private worst(
    tick: number,
    fault: boolean,
    from: Pose,
    m: Move,
  ): Pair | null {
    let max: Pair = [-1, -1];
    const consider = (to: Pose | null, used: boolean) => {
      if (!to || this.broken(tick + 1, from, to)) return false;
      const tail = this.visit(tick + 1, used, to);
      if (!tail) return false;
      const v: Pair = [
        m.energy + tail.value[0],
        this.loss(tick + 1, from, to) + tail.value[1],
      ];
      if (less(max, v)) max = v;
      return true;
    };
    if (!consider(m.to, fault)) return null;
    if (!fault)
      for (const s of m.stalls) if (!consider(s.to, true)) return null;
    return max;
  }
  private visit(tick: number, fault: boolean, p: Pose): Node {
    if (tick === this.H) return { value: [0, 0], target: [] };
    const k = this.key(tick, fault, p);
    const known = this.memo.get(k);
    if (known !== undefined) return known;
    let best: Node = null;
    if (!this.stranded(tick, p))
      for (const m of this.moves(p)) {
        const v = this.worst(tick, fault, p, m);
        // Targets arrive in order, so a strict test settles ties correctly.
        if (v && (!best || less(v, best.value)))
          best = { value: v, target: m.target };
      }
    this.memo.set(k, best);
    return best;
  }
  /** Opening problems that no instruction can repair. */
  openingFaults() {
    return obligations(this.score, 0, this.score.home, null);
  }
  solve(s: Spot = start(this.score)): Node {
    if (s.tick === 0 && this.openingFaults().length) return null;
    return this.visit(s.tick, s.fault, this.pose(s.cells));
  }
  /** Number of instructions before and after the guarantee, with values. */
  choices(s: Spot) {
    if (s.tick >= this.H) return { possible: 0, guaranteed: [] };
    const p = this.pose(s.cells);
    const all = this.moves(p);
    const guaranteed = all
      .map((m) => ({
        target: m.target,
        value: this.worst(s.tick, s.fault, p, m),
      }))
      .filter((x): x is { target: number[]; value: Pair } => !!x.value)
      .sort((a, b) =>
        less(a.value, b.value) ? -1 : less(b.value, a.value) ? 1 : 0,
      );
    return { possible: all.length, guaranteed };
  }
  admissible(s: Spot, target: number[]) {
    if (s.tick >= this.H) return false;
    const p = this.pose(s.cells);
    const m = this.moves(p).find((x) => x.target.join() === target.join());
    return !!m && !!this.worst(s.tick, s.fault, p, m);
  }
  /** Follow the preferred policy; pick decides each outcome. */
  private follow(s: Spot, worst: boolean) {
    const out: {
      tick: number;
      target: number[];
      outcome: number;
      cells: number[];
    }[] = [];
    let { tick, fault } = s;
    let p = this.pose(s.cells);
    while (tick < this.H) {
      const n = this.visit(tick, fault, p);
      if (!n) break;
      const m = this.moves(p).find((x) => x.target === n.target)!;
      let pick = { outcome: -1, to: m.to, used: fault };
      if (worst && !fault) {
        let top: Pair = [-1, -1];
        for (const o of [
          { outcome: -1, to: m.to, used: false },
          ...m.stalls.map((x) => ({ outcome: x.cube, to: x.to!, used: true })),
        ]) {
          const t = this.visit(tick + 1, o.used, o.to)!.value;
          const v: Pair = [
            m.energy + t[0],
            this.loss(tick + 1, p, o.to) + t[1],
          ];
          if (less(top, v)) {
            top = v;
            pick = o;
          }
        }
      }
      tick++;
      out.push({
        tick,
        target: m.target,
        outcome: pick.outcome,
        cells: pick.to.cells,
      });
      p = pick.to;
      fault = pick.used;
    }
    return out;
  }
  report(s: Spot = start(this.score)) {
    const began = performance.now();
    const before = this.states;
    const node = this.solve(s);
    return {
      feasible: !!node,
      target: node?.target ?? null,
      guaranteed: node?.value ?? null,
      worstBranch: node ? this.follow(s, true) : [],
      uninterrupted: node ? this.follow(s, false) : [],
      score: identity(this.score),
      model: this.model.version,
      modelId: identity(this.model),
      states: this.states,
      newStates: this.states - before,
      milliseconds: Math.round((performance.now() - began) * 100) / 100,
      peakMemoryMb: Math.round(process.resourceUsage().maxRSS / 1024),
    };
  }

  /**
   * Evidence for the separate verifier. `policy` is the rooted plan. `table`
   * gives the value of every state any instruction can lead to, so each claim
   * of "best" or "impossible" can be checked one step at a time.
   */
  certificate() {
    const root = this.key(0, false, this.pose(this.score.home));
    const node = this.solve();
    const faults = this.openingFaults();
    const table: Record<string, { value: Pair; target: number[] } | null> = {};
    for (const [k, v] of this.memo) table[k] = v;
    const policy: Record<string, unknown> = {};
    const losing: Record<string, unknown> = {};
    const plan = (tick: number, fault: boolean, p: Pose) => {
      const k = this.key(tick, fault, p);
      if (policy[k] || tick === this.H) return;
      const n = this.visit(tick, fault, p)!;
      const m = this.moves(p).find((x) => x.target === n.target)!;
      const next: Record<string, string> = {
        "-1": this.key(tick + 1, fault, m.to),
      };
      if (!fault)
        for (const s of m.stalls)
          next[s.cube] = this.key(tick + 1, true, s.to!);
      policy[k] = { target: n.target, value: n.value, next };
      plan(tick + 1, fault, m.to);
      if (!fault) for (const s of m.stalls) plan(tick + 1, true, s.to!);
    };
    const refute = (tick: number, fault: boolean, p: Pose) => {
      const k = this.key(tick, fault, p);
      if (losing[k]) return;
      if (this.stranded(tick, p)) {
        losing[k] = { reason: "stranded" };
        return;
      }
      const entry: Record<string, [number, string]> = {};
      losing[k] = { targets: entry };
      for (const m of this.moves(p)) {
        const outcomes: [number, Pose | null, boolean][] = [[-1, m.to, fault]];
        if (!fault)
          for (const s of m.stalls) outcomes.push([s.cube, s.to, true]);
        for (const [o, to, used] of outcomes) {
          const t = m.target.join();
          if (!to) entry[t] = [o, "collision"];
          else if (this.broken(tick + 1, p, to))
            entry[t] = [
              o,
              "violation: " +
                obligations(this.score, tick + 1, to.cells, p.cells).join("; "),
            ];
          else if (!this.visit(tick + 1, used, to)) {
            entry[t] = [o, "losing:" + this.key(tick + 1, used, to)];
            refute(tick + 1, used, to);
          } else continue;
          break;
        }
      }
    };
    if (node) plan(0, false, this.pose(this.score.home));
    else if (!faults.length) refute(0, false, this.pose(this.score.home));
    return {
      format: "parallax-certificate-1",
      score: identity(this.score),
      model: identity(this.model),
      modelVersion: this.model.version,
      root,
      feasible: !!node,
      value: node?.value ?? null,
      openingFaults: faults,
      worstPath: node ? this.follow(start(this.score), true) : [],
      policy,
      losing,
      table,
    };
  }

  /** Can the show end well if no cube ever stalls? */
  uninterruptedFeasible() {
    if (this.openingFaults().length) return false;
    let layer = new Set([this.pose(this.score.home)]);
    for (let t = 1; t <= this.H; t++) {
      const next = new Set<Pose>();
      for (const p of layer)
        for (const m of this.moves(p))
          if (!this.broken(t, p, m.to)) next.add(m.to);
      layer = next;
    }
    return layer.size > 0;
  }

  /** The director who only chases the next picture (paper's comparison). */
  greedy(s: Spot): number[] | null {
    if (s.tick >= this.H) return null;
    const cue = this.score.cues.find((c) => c.tick > s.tick);
    const goals = cue
      ? placements(this.score, cue).labelled
      : [this.score.home];
    const p = this.pose(s.cells);
    let best: number[] | null = null,
      low = Infinity;
    for (const m of this.moves(p)) {
      if (this.broken(s.tick + 1, p, m.to)) continue;
      const d = Math.min(
        ...goals.map((g) =>
          g.reduce((n, c, i) => n + distance(c, m.target[i]), 0),
        ),
      );
      if (d < low) {
        low = d;
        best = m.target;
      }
    }
    return best;
  }
  /** Every ending of the greedy director, and where it first loses the show. */
  compareGreedy() {
    const endings: { branch: string; outcome: string; tick: number }[] = [];
    let firstDifference: {
      tick: number;
      greedy: number[];
      preferred: number[];
    } | null = null;
    const walk = (s: Spot, prior: number[] | null, branch: string) => {
      if (s.tick === this.H) {
        endings.push({
          branch: branch || "no stall",
          outcome: "success",
          tick: s.tick,
        });
        return;
      }
      const target = this.greedy(s);
      const node = this.solve(s);
      if (
        target &&
        node &&
        node.target.join() !== target.join() &&
        (!firstDifference || s.tick < firstDifference.tick)
      )
        firstDifference = {
          tick: s.tick,
          greedy: target,
          preferred: node.target,
        };
      if (!target) {
        endings.push({
          branch: branch || "no stall",
          outcome: "no legal move",
          tick: s.tick,
        });
        return;
      }
      const p = this.pose(s.cells);
      const m = this.moves(p).find((x) => x.target === target)!;
      const outcomes: [number, Pose | null][] = [[-1, m.to]];
      if (!s.fault) for (const x of m.stalls) outcomes.push([x.cube, x.to]);
      for (const [o, to] of outcomes) {
        const name =
          o < 0 ? branch : "beat " + (s.tick + 1) + " stall " + label(o);
        if (!to || this.broken(s.tick + 1, p, to))
          endings.push({
            branch: name || "no stall",
            outcome: to
              ? obligations(this.score, s.tick + 1, to.cells, p.cells).join(
                  "; ",
                )
              : "collision",
            tick: s.tick + 1,
          });
        else
          walk(
            { tick: s.tick + 1, fault: s.fault || o >= 0, cells: to.cells },
            p.cells,
            name,
          );
      }
    };
    walk(start(this.score), null, "");
    return {
      firstDifference,
      branches: endings.length,
      failures: endings.filter((e) => e.outcome !== "success"),
    };
  }
}

export type Edit = [number, number, number]; // beat, screen, pixel
const compareEdits = (a: Edit[], b: Edit[]) => {
  for (let i = 0; i < a.length; i++)
    for (let k = 0; k < 3; k++)
      if (a[i][k] !== b[i][k]) return a[i][k] - b[i][k];
  return 0;
};
export function applyEdits(s: Score, edits: Edit[]): Score {
  const copy: Score = structuredClone(s);
  for (const [tick, screen, pixel] of edits) {
    const cue = copy.cues.find((c) => c.tick === tick)!;
    const m = cue.masks[screen];
    cue.masks[screen] = m.includes(pixel)
      ? m.filter((p) => p !== pixel)
      : [...m, pixel].sort((a, b) => a - b);
  }
  return copy;
}

/**
 * Fewest pixel edits that allow a guaranteed show; earliest list among ties.
 * Works backwards: for a choice of later pictures it keeps the set of winning
 * states, then tries each attainable picture for the cue before it. A forward
 * lower bound (edits needed when nothing stalls) removes hopeless choices.
 */
export function smallestEdits(s: Score, m: Model, limit = 30) {
  const began = performance.now();
  const free = new Planner({ ...s, cues: [] }, m);
  if (free.openingFaults().length)
    return {
      edits: null,
      reason: "the opening already shows the seal",
      tried: 0,
    };
  const H = s.haze.length;
  const seal = bits(s.seal);
  const want = new Map(s.cues.map((c) => [c.tick, picture(c.masks)]));
  const cost = (t: number, p: Pose) =>
    want.has(t) ? ones(want.get(t)! ^ p.picture) : 0;
  const ok = (a: Pose, b: Pose) => ((a.wall | b.wall) & seal) !== seal;
  const home = free.pose(s.home);
  // low[t]: least edits on beats 1..t to stand in each pose without a stall.
  // A stalled state is reached through a different path, so it has its own map.
  const low: [Map<Pose, number>, Map<Pose, number>][] = [
    [new Map([[home, 0]]), new Map()],
  ];
  const far = (t: number, p: Pose) =>
    p.cells.some((c, i) => distance(c, s.home[i]) > H - t);
  for (let t = 1; t <= H; t++) {
    const now: [Map<Pose, number>, Map<Pose, number>] = [new Map(), new Map()];
    const put = (f: number, from: Pose, to: Pose | null, base: number) => {
      if (!to || !ok(from, to) || far(t, to)) return;
      const v = base + cost(t, to);
      if (v < (now[f].get(to) ?? Infinity)) now[f].set(to, v);
    };
    for (const f of [0, 1])
      for (const [p, base] of low[t - 1][f])
        for (const mv of free.moves(p)) {
          put(f, p, mv.to, base);
          if (!f) for (const x of mv.stalls) put(1, p, x.to, base);
        }
    low.push(now);
  }
  const floor = low[H][0].get(home) ?? Infinity;
  if (floor === Infinity)
    return { edits: null, reason: "no movement avoids the seal", tried: 0 };
  let tried = 0;
  for (let k = floor; k <= limit; k++) {
    let best: Edit[] | null = null;
    const back = (
      t: number,
      win: [Set<Pose>, Set<Pose>],
      left: number,
      edits: Edit[],
    ) => {
      // win holds the states at beat t that satisfy everything after t.
      tried++;
      if (t === 0) {
        if (
          left === 0 &&
          win[0].has(home) &&
          (!best || compareEdits(edits, best) < 0)
        )
          best = edits;
        return;
      }
      // Group by picture: the cue must show one picture in every branch.
      const groups = new Map<number, [Set<Pose>, Set<Pose>]>();
      for (const f of [0, 1])
        for (const p of win[f]) {
          const c = cost(t, p);
          if (c > left || (low[t][f].get(p) ?? Infinity) > left) continue;
          const g = want.has(t) ? p.picture : -1;
          if (!groups.has(g)) groups.set(g, [new Set(), new Set()]);
          groups.get(g)![f].add(p);
        }
      for (const [g, set] of groups) {
        if (!set[0].size) continue;
        const spent = g < 0 ? 0 : ones(want.get(t)! ^ g);
        const before: [Set<Pose>, Set<Pose>] = [new Set(), new Set()];
        for (const f of [0, 1])
          for (const [p, base] of low[t - 1][f]) {
            if (base > left - spent) continue;
            for (const mv of free.moves(p)) {
              if (!set[f].has(mv.to) || !ok(p, mv.to)) continue;
              if (
                !f &&
                !mv.stalls.every((x) => x.to && set[1].has(x.to) && ok(p, x.to))
              )
                continue;
              before[f].add(p);
              break;
            }
          }
        if (!before[0].size) continue;
        const mine: Edit[] = [];
        if (g >= 0) {
          const d = want.get(t)! ^ g;
          for (let b = 0; b < 21; b++)
            if (d & (1 << b))
              mine.push(
                b < 6 ? [t, 0, b] : b < 12 ? [t, 1, b - 6] : [t, 2, b - 12],
              );
        }
        back(t - 1, before, left - spent, [...mine, ...edits]);
      }
    };
    back(H, [new Set([home]), new Set([home])], k, []);
    if (best)
      return {
        edits: best as Edit[],
        reason: null,
        tried,
        milliseconds: Math.round(performance.now() - began),
        score: applyEdits(s, best),
      };
  }
  return { edits: null, reason: "more than " + limit + " edits needed", tried };
}
export const pixelCount = SIZES.reduce((a, b) => a + b, 0);
