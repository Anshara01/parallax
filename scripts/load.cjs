// Seeded workload: 100 warm-up reads, then 1,000 operations from 20 clients.
// node scripts/load.cjs [--out file] [--stop "command" --start "command"]
// --stop and --start take one replica away at 30% and return it at 60%.
const fs = require("node:fs"),
  os = require("node:os");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const arg = (n, d) => {
  const i = process.argv.indexOf("--" + n);
  return i < 0 ? d : process.argv[i + 1];
};
const out = arg("out", "exports/load.json"),
  SEED = 241802,
  TOTAL = 1000,
  CLIENTS = 20;
let seed = SEED;
const rand = (n) => (seed = (seed * 16807) % 2147483647) % n;
const run = Date.now().toString(36);
const script = require(
  process.env.SCORE === "tide"
    ? "../data/encore.json"
    : "../data/premiere.json",
);
const roleOf = (a) =>
  a === "record" ? "operator" : a === "publish" ? "critic" : "director";
const tokens = {},
  samples = [],
  began = Date.now();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function login(name) {
  const password =
    process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local";
  const r = await fetch(base + "/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, password }),
  });
  if (!r.ok) throw Error("login failed");
  tokens[name] = (await r.json()).token;
}
async function once(row, role, path, body) {
  const t = performance.now(),
    at = new Date().toISOString();
  let status = 0,
    node = null,
    request = null,
    data = null;
  try {
    const r = await fetch(base + "/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + tokens[role],
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await r.text(); // the clock stops when the whole reply is here
    status = r.status;
    node = r.headers.get("x-node");
    request = r.headers.get("x-request-id");
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  } catch {
    status = 0;
  }
  samples.push({
    ...row,
    at,
    ms: +(performance.now() - t).toFixed(2),
    status,
    node,
    request,
  });
  return { status, data };
}
(async () => {
  for (const r of ["director", "operator", "critic"]) await login(r);
  // Build the same plan from the seed every time: about a fifth are decisions.
  const plans = Array.from({ length: CLIENTS }, (_, c) => {
    const steps = [];
    let n = 0;
    for (let i = 0; i < TOTAL / CLIENTS; i++) {
      const roll = rand(100);
      if (roll < 24 && n < script.length)
        steps.push({ kind: "decision", step: n++ });
      else if (roll < 26 && n > 1) steps.push({ kind: "deliberate conflict" });
      else if (roll < 36 && n)
        steps.push({ kind: "history read", back: rand(50) });
      else steps.push({ kind: "live read" });
    }
    return { show: `load-${run}-${c}`, steps };
  });
  for (let i = 0; i < 100; i++)
    await once(
      { kind: "warm-up" },
      "critic",
      "api/show/" + plans[i % CLIENTS].show,
    );
  const events = {};
  let done = 0;
  const shell = (name) => {
    const c = arg(name);
    if (c && !events[name]) {
      events[name] = { at: new Date().toISOString(), afterOperations: done };
      require("node:child_process").exec(c, () => {
        events[name].finished = new Date().toISOString();
      });
    }
  };
  const start = Date.now(),
    keys = [];
  await Promise.all(
    plans.map(async (p) => {
      let version = 0;
      const path = "api/show/" + p.show;
      for (const s of p.steps) {
        if (done >= TOTAL * 0.3) shell("stop");
        // Restarting before the stop has finished would do nothing.
        if (done >= TOTAL * 0.6 && events.stop?.finished) shell("start");
        if (s.kind === "live read")
          await once({ kind: s.kind }, "critic", path);
        else if (s.kind === "history read")
          await once(
            { kind: s.kind },
            "critic",
            path + "?at=" + (s.back % (version + 1)),
          );
        else if (s.kind === "deliberate conflict")
          await once({ kind: s.kind }, "director", path, {
            action: "open",
            version: 0,
            key: crypto.randomUUID(),
          });
        else {
          const cmd = { ...script[s.step], key: crypto.randomUUID(), version };
          const row = { kind: "decision", show: p.show, key: cmd.key },
            entry = {
              show: p.show,
              key: cmd.key,
              acknowledged: false,
              attempts: 0,
            };
          keys.push(entry);
          while (entry.attempts < 6) {
            entry.attempts++;
            const r = await once(
              { ...row, attempt: entry.attempts },
              roleOf(cmd.action),
              path,
              cmd,
            );
            if (r.status === 201) {
              entry.acknowledged = true;
              entry.version = version = r.data.version;
              break;
            }
            if (r.status && r.status < 500) break;
            await wait(250); // same key, so a hidden success is not repeated
          }
        }
        done++;
      }
    }),
  );
  const seconds = (Date.now() - start) / 1000;
  for (let i = 0; arg("stop") && !events.stop?.finished && i < 60; i++)
    await wait(500);
  shell("start"); // in case the workload ended first

  for (let i = 0; arg("start") && !events.start?.finished && i < 60; i++)
    await wait(1000);
  // After the restore both replicas must answer again.
  const nodes = {};
  for (let i = 0; i < 60 && Object.keys(nodes).length < 2; i++) {
    const r = await fetch(base + "/health").catch(() => null);
    if (r?.ok) {
      const n = r.headers.get("x-node");
      nodes[n] = (nodes[n] || 0) + 1;
      if (Object.keys(nodes).length === 2)
        events.bothAnswering = new Date().toISOString();
    }
    await wait(500);
  }
  const journal = new Map();
  for (const p of plans)
    for (const e of (
      await once(
        { kind: "reconcile" },
        "critic",
        "api/show/" + p.show + "/events",
      )
    ).data)
      journal.set(e.key, e.version);
  const rank = (a, q) => (a.length ? a[Math.ceil(q * a.length) - 1] : null);
  const timing = (kind) => {
    const a = samples
      .filter((s) => s.kind === kind && s.status >= 200 && s.status < 300)
      .map((s) => s.ms)
      .sort((x, y) => x - y);
    return { ok: a.length, p50: rank(a, 0.5), p95: rank(a, 0.95) };
  };
  const main = samples.filter(
    (s) => !["warm-up", "reconcile"].includes(s.kind),
  );
  const expected = (s) =>
    s.kind === "deliberate conflict"
      ? s.status === 409
      : s.status >= 200 && s.status < 300;
  const failures = main.filter((s) => !expected(s));
  const by = (f) =>
    main.reduce((o, s) => ({ ...o, [f(s)]: (o[f(s)] || 0) + 1 }), {});
  const summary = {
    when: new Date(began).toISOString(),
    seed: SEED,
    operations: TOTAL,
    clients: CLIENTS,
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGb: Math.round(os.totalmem() / 2 ** 30),
    },
    shows: CLIENTS,
    mix: by((s) => s.kind),
    seconds,
    throughput: +(TOTAL / seconds).toFixed(1),
    liveRead: timing("live read"),
    historyRead: timing("history read"),
    decision: timing("decision"),
    responsesByReplica: by((s) => s.node || "none"),
    statuses: by((s) => s.status),
    deliberateConflicts: main.filter((s) => s.kind === "deliberate conflict")
      .length,
    unexpectedFailures: failures.length,
    failureRate: +(failures.length / main.length).toFixed(4),
    interruption: events,
    reconciliation: {
      decisions: keys.length,
      acknowledged: keys.filter((k) => k.acknowledged).length,
      acknowledgedButMissing: keys.filter(
        (k) => k.acknowledged && journal.get(k.key) !== k.version,
      ).length,
      unacknowledged: keys
        .filter((k) => !k.acknowledged)
        .map((k) => ({ ...k, inJournal: journal.has(k.key) })),
      retried: keys.filter((k) => k.attempts > 1).length,
      journalKeys: journal.size,
      unexplainedJournalKeys: [...journal.keys()].filter(
        (k) => !keys.some((x) => x.key === k),
      ).length,
    },
  };
  fs.mkdirSync(require("node:path").dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ summary, samples }));
  console.log(JSON.stringify(summary, null, 2));
  const r = summary.reconciliation;
  if (
    r.acknowledgedButMissing ||
    r.unexplainedJournalKeys ||
    (!arg("stop") && summary.failureRate >= 0.01)
  )
    process.exitCode = 1;
})();
