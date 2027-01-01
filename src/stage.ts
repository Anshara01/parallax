// Geometry, movement and cost rules of the tower. No planning happens here.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export type Cue = { tick: number; masks: number[][] };
export type Score = {
  title: string;
  home: number[];
  blocked: number[];
  seal: number[];
  haze: number[];
  cues: Cue[];
};
export type Model = {
  version: string;
  kind?: string;
  w: number[];
  [extra: string]: unknown;
};
export type Observation = { contrast: number; focus: number; haze: number };
export type Position = {
  cells: number[];
  prior: number[] | null; // pose one beat earlier, kept by the salt wall
  tick: number;
  energy: number;
  loss: number;
  fault: boolean; // true once the single permitted stall has been used
};

const load = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));
export const score: Score = load(
  process.env.SCORE === "tide" ? "tide" : "orbit",
);
export const model: Model = load("model");
export const nameOf = (m: Model) => m.version + "/" + identity(m);
/** Every model this release can replay, by the name kept in the journal. */
export const models = new Map<string, Model>(
  ["model", "model-alternative", "model-starter"].map((f) => {
    const m: Model = load(f);
    return [nameOf(m), m];
  }),
);

export const SCREENS = ["East", "West", "Roof"];
export const SIZES = [6, 6, 9];
export const label = (i: number) => String.fromCharCode(65 + i);
export const coord = (i: number) => [
  i % 3,
  Math.floor(i / 3) % 3,
  Math.floor(i / 9),
];
const unique = (a: number[]) => [...new Set(a)].sort((x, y) => x - y);

/** Stable identity of a score or model, independent of key order. */
export function identity(value: unknown): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, sorted(x)]),
          )
        : v;
  return createHash("sha256")
    .update(JSON.stringify(sorted(value)))
    .digest("hex")
    .slice(0, 16);
}

/** East, West, Roof and salt-wall pixels cast by one cube. */
export function shadow(cell: number) {
  const [x, y, z] = coord(cell);
  return [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z];
}
export function project(cells: number[]) {
  const pixels = cells.map(shadow);
  return [0, 1, 2, 3].map((k) => unique(pixels.map((p) => p[k])));
}

/** What the caretaker sees: this beat's marks plus the previous beat's. */
export function wall(cells: number[], prior: number[] | null) {
  const current = project(cells)[3];
  const previous = prior ? project(prior)[3] : [];
  return {
    current,
    previous,
    visible: unique([...current, ...previous]),
    fresh: current.filter((p) => !previous.includes(p)),
    persisting: previous.filter((p) => !current.includes(p)),
    both: current.filter((p) => previous.includes(p)),
  };
}

const QUAD = (c: number, f: number, h: number) => [
  1,
  c,
  f,
  h,
  c * c,
  f * f,
  h * h,
  c * f,
  c * h,
  f * h,
];
export function features(kind: string | undefined, s: Observation) {
  const c = s.contrast / 100,
    f = s.focus / 100,
    h = s.haze / 25;
  return kind === "quadratic" ? QUAD(c, f, h) : [1, c, f, h];
}
export function probability(s: Observation, m: Model = model) {
  if (m.kind === "constant") return m.w[0];
  const z = features(m.kind, s).reduce((a, v, i) => a + v * m.w[i], 0);
  return 1 / (1 + Math.exp(-z));
}
/** Nearest integer, halves upward. */
export const beatLoss = (p: number) => Math.floor(1000 * (1 - p) + 0.5);

/** Reason why a requested motion is geometrically impossible, or null. */
export function motionFault(
  s: Score,
  from: number[],
  to: number[],
): string | null {
  for (const c of to)
    if (!Number.isInteger(c) || c < 0 || c > 17) return "outside the lattice";
  for (const c of to)
    if (s.blocked.includes(c)) return "cell " + c + " is blocked";
  const moving = to.map((_, i) => i).filter((i) => to[i] !== from[i]);
  for (const i of moving) {
    const a = coord(from[i]),
      b = coord(to[i]);
    // Compare coordinates, not cell numbers: 2 to 3 is not a unit step.
    if (a.reduce((n, v, k) => n + Math.abs(v - b[k]), 0) !== 1)
      return label(i) + " does not move one unit along one axis";
  }
  if (new Set(to).size !== to.length) return "two cubes share a destination";
  for (const i of moving)
    for (const j of moving)
      if (i < j && to[i] === from[j] && to[j] === from[i])
        return label(i) + " and " + label(j) + " exchange places";
  return null;
}

export const energyOf = (from: number[], to: number[]) =>
  to.reduce((n, c, i) => {
    const d = Math.abs(c - from[i]);
    return n + (d === 0 ? 0 : d === 9 ? 2 : 1);
  }, 0);

export function cueDifference(s: Score, tick: number, cells: number[]) {
  const cue = s.cues.find((c) => c.tick === tick);
  if (!cue) return [];
  const masks = project(cells);
  return cue.masks.map((wanted, k) => ({
    screen: k,
    missing: wanted.filter((p) => !masks[k].includes(p)),
    extra: masks[k].filter((p) => !wanted.includes(p)),
  }));
}

/** Every artistic obligation the realised frame breaks. Empty means success. */
export function obligations(
  s: Score,
  tick: number,
  cells: number[],
  prior: number[] | null,
) {
  const out: string[] = [];
  const visible = wall(cells, prior).visible;
  if (s.seal.every((p) => visible.includes(p)))
    out.push("seal visible on the salt wall");
  for (const d of cueDifference(s, tick, cells))
    if (d.missing.length || d.extra.length)
      out.push("cue differs on " + SCREENS[d.screen]);
  if (tick === s.haze.length && cells.some((c, i) => c !== s.home[i]))
    out.push("cubes are not home at the closing beat");
  return out;
}

export function start(s: Score): Position {
  return {
    cells: [...s.home],
    prior: null,
    tick: 0,
    energy: 0,
    loss: 0,
    fault: false,
  };
}

export type Result = {
  legal: boolean; // the motion itself is possible
  reasons: string[]; // why it is refused; empty when everything holds
  moving: string[];
  proposed: number[];
  frame: Position | null;
};
/** Carry out one beat. outcome -1 is full execution, otherwise a stalled cube. */
export function perform(
  s: Score,
  m: Model,
  at: Position,
  target: number[],
  outcome = -1,
): Result {
  const refuse = (reason: string, moving: string[] = []): Result => ({
    legal: false,
    reasons: [reason],
    moving,
    proposed: target,
    frame: null,
  });
  if (!Array.isArray(target) || target.length !== at.cells.length)
    return refuse("target must list every cube");
  if (at.tick >= s.haze.length) return refuse("the performance has ended");
  const index = target
    .map((_, i) => i)
    .filter((i) => target[i] !== at.cells[i]);
  const moving = index.map(label);
  if (index.length > 2) return refuse("more than two cubes move", moving);
  const planned = motionFault(s, at.cells, target);
  if (planned) return refuse(planned, moving);
  if (outcome !== -1) {
    if (at.fault) return refuse("the permitted stall is already used", moving);
    if (!index.includes(outcome))
      return refuse("only a moving cube can stall", moving);
  }
  const cells = target.map((c, i) => (i === outcome ? at.cells[i] : c));
  const actual = outcome === -1 ? null : motionFault(s, at.cells, cells);
  if (actual) return refuse("after the stall, " + actual, moving);
  const tick = at.tick + 1;
  const moved = cells.filter((c, i) => c !== at.cells[i]).length;
  const p = probability(
    {
      // "Fresh" is read as the marks cast by the realised frame itself.
      contrast: 20 * wall(cells, at.cells).current.length,
      focus: 100 - 20 * moved,
      haze: s.haze[at.tick],
    },
    m,
  );
  return {
    legal: true,
    reasons: obligations(s, tick, cells, at.cells),
    moving,
    proposed: target,
    frame: {
      tick,
      cells,
      prior: [...at.cells],
      energy: at.energy + energyOf(at.cells, target), // motor draws the request
      loss: at.loss + beatLoss(p),
      fault: at.fault || outcome >= 0,
    },
  };
}

export function analyse(s: Score, at: Position) {
  const difference = cueDifference(s, at.tick, at.cells);
  return {
    masks: project(at.cells),
    wall: wall(at.cells, at.prior),
    difference,
    match: difference.every((d) => !d.missing.length && !d.extra.length),
    breaches: obligations(s, at.tick, at.cells, at.prior),
    next: s.cues.find((c) => c.tick > at.tick),
  };
}

/** All placements that satisfy one cue, ignoring how to get there. */
export function placements(s: Score, cue: Cue) {
  const want = JSON.stringify(cue.masks.map(unique));
  const labelled: number[][] = [];
  const visit = (a: number[]) => {
    if (a.length === s.home.length) {
      if (JSON.stringify(project(a).slice(0, 3)) === want) labelled.push(a);
      return;
    }
    for (let c = 0; c < 18; c++)
      if (!s.blocked.includes(c) && !a.includes(c)) visit([...a, c]);
  };
  visit([]);
  const sets = [...new Set(labelled.map((a) => unique(a).join(",")))].map((k) =>
    k.split(",").map(Number),
  );
  return { tick: cue.tick, occupied: sets, labelled };
}

/** Problems with the form of a score. An unattainable picture is not one. */
export function scoreErrors(raw: unknown): string[] {
  const e: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return ["score must be an object"];
  const s = raw as Record<string, unknown>;
  const allowed = ["title", "home", "blocked", "seal", "haze", "cues"];
  for (const k of Object.keys(s))
    if (!allowed.includes(k)) e.push("unknown field " + k);
  const list = (
    name: string,
    v: unknown,
    lo: number,
    hi: number,
    max: number,
    distinct = true,
  ): number[] | null => {
    if (!Array.isArray(v)) {
      e.push(name + " must be an array");
      return null;
    }
    if (v.length < lo || v.length > hi)
      e.push(name + " must have " + lo + " to " + hi + " entries");
    if (!v.every((x) => Number.isInteger(x) && x >= 0 && x <= max)) {
      e.push(name + " entries must be integers from 0 to " + max);
      return null;
    }
    if (distinct && new Set(v).size !== v.length)
      e.push(name + " contains duplicates");
    return v;
  };
  if (typeof s.title !== "string" || !s.title.trim() || s.title.length > 120)
    e.push("title must be text");
  const home = list("home", s.home, 2, 4, 17);
  const blocked = list("blocked", s.blocked, 0, 4, 17);
  if (home && blocked && home.some((c) => blocked.includes(c)))
    e.push("home uses a blocked cell");
  list("seal", s.seal, 1, 10, 9);
  const haze = list("haze", s.haze, 4, 8, 25, false);
  if (!Array.isArray(s.cues)) e.push("cues must be an array");
  else {
    let last = 0;
    s.cues.forEach((c, n) => {
      const at = "cue " + (n + 1);
      if (!c || typeof c !== "object") return e.push(at + " must be an object");
      for (const k of Object.keys(c))
        if (k !== "tick" && k !== "masks") e.push(at + " unknown field " + k);
      if (
        !Number.isInteger(c.tick) ||
        c.tick < 1 ||
        (haze && c.tick > haze.length)
      )
        e.push(at + " tick is outside the performance");
      else if (c.tick <= last) e.push(at + " ticks must increase");
      else last = c.tick;
      if (!Array.isArray(c.masks) || c.masks.length !== 3)
        return e.push(at + " needs three masks");
      c.masks.forEach((m: unknown, k: number) =>
        list(at + " " + SCREENS[k], m, 0, SIZES[k], SIZES[k] - 1),
      );
    });
  }
  return e;
}
