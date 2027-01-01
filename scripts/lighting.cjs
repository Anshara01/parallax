// Shared pieces of training and evaluation. Sessions are never split.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { features, probability } = require("../dist/stage");
const text = fs.readFileSync("data/studio.json", "utf8");
const rows = JSON.parse(text);
const pick = (a, b) => rows.filter((r) => r.batch >= a && r.batch <= b);
const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);

/** Logistic regression by Newton's method with a small ridge penalty. */
function fit(kind, data, ridge) {
  const X = data.map((r) => features(kind, r)),
    k = X[0].length;
  let w = Array(k).fill(0);
  for (let step = 0; step < 50; step++) {
    const g = Array(k).fill(0),
      H = Array.from({ length: k }, () => Array(k).fill(0));
    X.forEach((x, n) => {
      const p = 1 / (1 + Math.exp(-x.reduce((a, v, i) => a + v * w[i], 0)));
      for (let i = 0; i < k; i++) {
        g[i] += (data[n].visible - p) * x[i];
        for (let j = 0; j < k; j++) H[i][j] += p * (1 - p) * x[i] * x[j];
      }
    });
    for (let i = 0; i < k; i++) {
      if (i) g[i] -= ridge * w[i]; // the intercept is not penalised
      H[i][i] += i ? ridge : 1e-9;
    }
    const d = solve(H, g);
    w = w.map((v, i) => v + d[i]);
    if (Math.max(...d.map(Math.abs)) < 1e-10) break;
  }
  return w;
}
function solve(A, b) {
  const M = A.map((r, i) => [...r, b[i]]),
    n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
/** Brier score and five equal bands; only the last band includes one. */
function assess(model, data) {
  const bins = Array.from({ length: 5 }, () => []);
  const errors = data.map((r) => {
    const p = probability(r, model);
    bins[Math.min(4, Math.floor(p * 5))].push({ p, y: r.visible });
    return (p - r.visible) ** 2;
  });
  return {
    n: data.length,
    brier: mean(errors),
    bands: bins.map((b, i) => ({
      band: `[${(i / 5).toFixed(1)}, ${((i + 1) / 5).toFixed(1)}${i === 4 ? "]" : ")"}`,
      n: b.length,
      predicted: mean(b.map((s) => s.p)),
      observed: mean(b.map((s) => s.y)),
      empty: !b.length,
    })),
  };
}
module.exports = {
  rows,
  pick,
  mean,
  fit,
  assess,
  dataHash: createHash("sha256").update(text).digest("hex").slice(0, 16),
};
