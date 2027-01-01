// Independent certificate check. It shares no code with the planner.
// node scripts/verify.cjs certificate.json score.json model.json
const { createHash } = require("node:crypto");

const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortKeys(v[k])]),
        )
      : v;
const idOf = (v) =>
  createHash("sha256")
    .update(JSON.stringify(sortKeys(v)))
    .digest("hex")
    .slice(0, 16);

function rules(score, model) {
  const H = score.haze.length;
  const X = (c) => c % 3,
    Y = (c) => ((c - (c % 3)) / 3) % 3,
    Z = (c) => (c > 8 ? 1 : 0);
  const steps = (a, b) =>
    Math.abs(X(a) - X(b)) + Math.abs(Y(a) - Y(b)) + Math.abs(Z(a) - Z(b));
  const wall = (cells) => new Set(cells.map((c) => X(c) + Y(c) + 5 * Z(c)));
  const screens = [
    (c) => X(c) + 3 * Z(c),
    (c) => Y(c) + 3 * Z(c),
    (c) => X(c) + 3 * Y(c),
  ];
  const possible = (a, b) => {
    for (let i = 0; i < a.length; i++) {
      if (b[i] !== a[i] && steps(a[i], b[i]) !== 1) return false;
      if (score.blocked.includes(b[i])) return false;
      for (let j = 0; j < i; j++) {
        if (b[i] === b[j]) return false;
        if (b[i] === a[j] && b[j] === a[i] && b[i] !== a[i]) return false;
      }
    }
    return true;
  };
  const targets = (a) => {
    let list = [[]];
    for (const from of a) {
      const reach = [];
      for (let c = 0; c < 18; c++) if (steps(from, c) <= 1) reach.push(c);
      list = list.flatMap((h) => reach.map((c) => [...h, c]));
    }
    return list.filter(
      (b) => b.filter((c, i) => c !== a[i]).length <= 2 && possible(a, b),
    );
  };
  const violated = (tick, a, b) => {
    const seen = new Set([...wall(a), ...wall(b)]);
    if (score.seal.every((p) => seen.has(p))) return true;
    for (const cue of score.cues)
      if (cue.tick === tick)
        for (let k = 0; k < 3; k++) {
          const dark = new Set(b.map(screens[k]));
          if (dark.size !== cue.masks[k].length) return true;
          if (cue.masks[k].some((p) => !dark.has(p))) return true;
        }
    return tick === H && b.join() !== score.home.join();
  };
  const chance = (contrast, focus, haze) => {
    if (model.kind === "constant") return model.w[0];
    const c = contrast / 100,
      f = focus / 100,
      h = haze / 25;
    const x =
      model.kind === "quadratic"
        ? [1, c, f, h, c * c, f * f, h * h, c * f, c * h, f * h]
        : [1, c, f, h];
    let z = 0;
    for (let i = 0; i < x.length; i++) z += x[i] * model.w[i];
    return 1 / (1 + Math.exp(-z));
  };
  const price = (tick, a, target, b) => {
    let energy = 0,
      moved = 0;
    for (let i = 0; i < a.length; i++) {
      if (target[i] !== a[i]) energy += Z(target[i]) === Z(a[i]) ? 1 : 2;
      if (b[i] !== a[i]) moved++;
    }
    const p = chance(20 * wall(b).size, 100 - 20 * moved, score.haze[tick - 1]);
    return [energy, Math.floor(1000 * (1 - p) + 0.5)];
  };
  const outcomes = (a, t, fault) => {
    const list = [[-1, t]];
    if (!fault)
      t.forEach((c, i) => {
        if (c !== a[i]) list.push([i, t.map((v, j) => (j === i ? a[j] : v))]);
      });
    return list;
  };
  return { H, steps, possible, targets, violated, price, outcomes, wall };
}
const beats = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
const same = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.join() === b.join();

function verify(cert, score, model) {
  const fail = (claim, at) => ({
    valid: false,
    legal: false,
    optimal: false,
    rejected: claim,
    at,
  });
  const R = rules(score, model);
  if (cert.format !== "parallax-certificate-1") return fail("unknown format");
  if (cert.score !== idOf(score))
    return fail("certificate is for another score");
  if (cert.model !== idOf(model))
    return fail("certificate is for another model");
  const name = (tick, used, cells) =>
    tick + "|" + (used ? 1 : 0) + "|" + cells.join();
  const parse = (k) => {
    const [t, f, c] = k.split("|");
    return { tick: +t, used: f === "1", cells: c.split(",").map(Number) };
  };
  const root = name(0, false, score.home);
  if (cert.root !== root) return fail("the root is not the opening", cert.root);
  const opening = score.seal.every((p) => R.wall(score.home).has(p));
  if (opening)
    return cert.feasible
      ? fail("the opening already shows the seal", root)
      : {
          valid: true,
          legal: true,
          optimal: true,
          feasible: false,
          checked: 1,
        };

  // 1. The plan is playable: every outcome present, lawful and costed.
  let legal = true;
  if (cert.feasible) {
    const done = new Map();
    const walk = (k) => {
      if (done.has(k)) return done.get(k);
      const { tick, used, cells } = parse(k);
      if (tick === R.H) return same(cells, score.home) ? [0, 0] : null;
      const n = cert.policy[k];
      if (!n) throw { claim: "missing policy entry", at: k };
      if (
        n.target.length !== cells.length ||
        n.target.some((c) => !(c >= 0 && c < 18))
      )
        throw { claim: "malformed target", at: k };
      if (
        n.target.filter((c, i) => c !== cells[i]).length > 2 ||
        !R.possible(cells, n.target)
      )
        throw { claim: "impossible instruction", at: k };
      let top = [-1, -1];
      const all = R.outcomes(cells, n.target, used);
      if (Object.keys(n.next).length !== all.length)
        throw { claim: "an outcome branch is absent or invented", at: k };
      for (const [o, real] of all) {
        const to = name(tick + 1, used || o >= 0, real);
        // The beat must advance, which also rules out cycles.
        if (n.next[o] !== to)
          throw { claim: "wrong successor for outcome " + o, at: k };
        if (!R.possible(cells, real))
          throw { claim: "outcome " + o + " collides", at: k };
        if (R.violated(tick + 1, cells, real))
          throw { claim: "outcome " + o + " breaks an obligation", at: k };
        const tail = walk(to);
        if (!tail) throw { claim: "claimed success is not home", at: to };
        const [e, l] = R.price(tick + 1, cells, n.target, real);
        const v = [e + tail[0], l + tail[1]];
        if (beats(top, v)) top = v;
      }
      if (!same(n.value, top)) throw { claim: "value should be " + top, at: k };
      done.set(k, top);
      return top;
    };
    try {
      if (!same(walk(root), cert.value))
        return fail("root value disagrees", root);
    } catch (e) {
      if (!e.claim) throw e;
      return fail(e.claim, e.at);
    }
  } else if (cert.value !== null)
    return fail("an impossible score has no value", root);

  // 2. Nothing better was missed: each table value follows from the next beat.
  const seen = new Set(),
    queue = [root];
  const reject = (claim, at) => ({
    ...fail(claim, at),
    legal: legal && !!cert.feasible,
  });
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    if (seen.has(k)) continue;
    seen.add(k);
    const { tick, used, cells } = parse(k);
    if (!(k in cert.table)) return reject("state value is missing", k);
    const said = cert.table[k];
    const away = cells.map((c, i) => R.steps(c, score.home[i]));
    const left = R.H - tick;
    if (Math.max(...away) > left || away.reduce((a, b) => a + b) > 2 * left) {
      if (said) return reject("home is out of reach", k);
      continue;
    }
    let best = null;
    for (const t of R.targets(cells)) {
      let top = [-1, -1],
        lost = false,
        unknown = null;
      for (const [o, real] of R.outcomes(cells, t, used)) {
        if (!R.possible(cells, real) || R.violated(tick + 1, cells, real)) {
          lost = true;
          break;
        }
        if (tick + 1 === R.H) {
          const v = R.price(tick + 1, cells, t, real);
          if (beats(top, v)) top = v;
          continue;
        }
        const to = name(tick + 1, used || o >= 0, real);
        if (!(to in cert.table)) {
          unknown = to;
          continue;
        }
        queue.push(to);
        const tail = cert.table[to];
        if (!tail) {
          lost = true;
          break;
        }
        const [e, l] = R.price(tick + 1, cells, t, real);
        const v = [e + tail.value[0], l + tail.value[1]];
        if (beats(top, v)) top = v;
      }
      if (lost) continue;
      if (unknown) return reject("an alternative was never evaluated", unknown);
      if (
        !best ||
        beats(top, best.value) ||
        (same(top, best.value) && before(t, best.target))
      )
        best = { value: top, target: t };
    }
    if (!best !== !said)
      return reject(best ? "state is winnable" : "state is losing", k);
    if (best && !same(best.value, said.value))
      return reject("optimum is " + best.value, k);
    if (best && !same(best.target, said.target))
      return reject("tie should pick " + best.target, k);
  }
  if (!!cert.table[root] !== !!cert.feasible)
    return reject("verdict disagrees with the table", root);
  if (cert.feasible && !same(cert.table[root].value, cert.value))
    return reject("legal, but not the required optimum", root);

  // 3. An impossible score lists a refutation for every instruction.
  if (!cert.feasible) {
    const open = [root],
      read = new Set();
    while (open.length) {
      const k = open.pop();
      if (read.has(k)) continue;
      read.add(k);
      const { tick, used, cells } = parse(k),
        n = cert.losing[k];
      if (!n) return reject("losing state has no explanation", k);
      if (n.reason === "stranded") continue; // bound already checked above
      for (const t of R.targets(cells)) {
        const r = n.targets[t.join()];
        if (!r) return reject("instruction " + t + " is not refuted", k);
        const real = (R.outcomes(cells, t, used).find(([o]) => o === r[0]) ||
          [])[1];
        if (!real) return reject("refutation uses a forbidden outcome", k);
        if (r[1].startsWith("losing:")) {
          if (r[1].slice(7) !== name(tick + 1, used || r[0] >= 0, real))
            return reject("refutation points to the wrong state", k);
          open.push(r[1].slice(7));
        } else if (
          R.possible(cells, real) &&
          !R.violated(tick + 1, cells, real)
        )
          return reject("claimed violation does not happen", k);
      }
    }
  }
  return {
    valid: true,
    legal: true,
    optimal: true,
    feasible: cert.feasible,
    value: cert.value,
    checked: seen.size,
  };
}
const before = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
module.exports = { verify, rules, idOf };
if (require.main === module) {
  const read = (f) => JSON.parse(require("node:fs").readFileSync(f));
  const [c, s = "data/orbit.json", m = "data/model.json"] =
    process.argv.slice(2);
  const result = verify(read(c), read(s), read(m));
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.valid ? 0 : 1;
}
