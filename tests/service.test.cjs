// Runs the built application over HTTP. With TEST_DATABASE_URL (and optionally
// TEST_REDIS_URL) two replicas share real PostgreSQL and Redis. Without it one
// local process is used and the PostgreSQL-only cases are skipped.
const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { rmSync } = require("node:fs");
const url = process.env.TEST_DATABASE_URL,
  skip = url ? false : "needs TEST_DATABASE_URL";
const ports = url ? [3311, 3312] : [3311];
const password = (r) => r + "-password";
const env = {
  ...process.env,
  HOST: "127.0.0.1",
  JWT_SECRET: "t".repeat(40),
  DB_FILE: "test.sqlite",
  SCORE: "orbit",
  ...(url ? { DATABASE_URL: url } : {}),
  ...(process.env.TEST_REDIS_URL
    ? { REDIS_URL: process.env.TEST_REDIS_URL }
    : {}),
  DIRECTOR_PASSWORD: password("director"),
  OPERATOR_PASSWORD: password("operator"),
  CRITIC_PASSWORD: password("critic"),
};
const run = Date.now().toString(36);
let children = [],
  tokens = {},
  n = 0;
const name = (s) => s + "-" + run;
async function call(
  path,
  { as, body, port = ports[n++ % ports.length], token = tokens[as] } = {},
) {
  const r = await fetch(`http://127.0.0.1:${port}/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body && JSON.stringify(body),
  });
  return {
    status: r.status,
    data: await r.json().catch(() => null),
    headers: r.headers,
  };
}
const role = { record: "operator", publish: "critic" };
const key = () => crypto.randomUUID();
async function play(show, actions, from = 0) {
  let version = from,
    last;
  for (const a of actions) {
    last = await call("api/show/" + show, {
      as: role[a.action] || "director",
      body: { ...a, key: key(), version },
    });
    assert.equal(last.status, 201, JSON.stringify(last.data));
    version = last.data.version;
  }
  return last.data;
}
async function launch(port, extra = {}) {
  const c = spawn("node", ["dist/main.js"], {
    env: { ...env, PORT: port, NODE_NAME: "node-" + port, ...extra },
    stdio: ["ignore", "ignore", "inherit"],
  });
  children.push(c);
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`http://127.0.0.1:${port}/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return c;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("server did not start");
}
before(async () => {
  rmSync("test.sqlite", { force: true });
  if (url) execFileSync("node", ["dist/migrate.js"], { env });
  for (const p of ports) await launch(p);
  for (const r of ["director", "operator", "critic"])
    tokens[r] = (
      await call("login", { body: { name: r, password: password(r) } })
    ).data.token;
});
after(() => {
  children.forEach((c) => c.kill());
  rmSync("test.sqlite", { force: true });
});
const premiere = require("../data/premiere.json");

test("401 without a session, and for a token not sent as Bearer", async () => {
  assert.equal((await call("api/score")).status, 401);
  const r = await fetch(`http://127.0.0.1:${ports[0]}/api/score`, {
    headers: { Authorization: tokens.critic },
  });
  assert.equal(r.status, 401);
});
test("403 when a desk uses another desk's action", async () => {
  const r = await call("api/show/" + name("deny"), {
    as: "critic",
    body: { action: "open", version: 0, key: key() },
  });
  assert.equal(r.status, 403);
  assert.ok(r.data.request);
});
test("400 for unknown fields, foreign payload and missing payload", async () => {
  const p = "api/show/" + name("bad"),
    base = { version: 0, key: key() };
  for (const b of [
    { ...base, action: "open", mood: 1 },
    { ...base, action: "open", target: [0, 2, 16] },
    { ...base, action: "queue" },
    { ...base, action: "record" },
  ])
    assert.equal(
      (
        await call(p, {
          as: b.action === "record" ? "operator" : "director",
          body: b,
        })
      ).status,
      400,
    );
  assert.equal((await call(p, { as: "critic" })).data.version, 0);
});
test("the supplied premiere reaches publication across replicas", async () => {
  const s = await play(name("full"), premiere);
  assert.deepEqual([s.phase, s.version, s.energy], ["Published", 19, 12]);
  const r = await call("api/show/" + name("full") + "/review", {
    as: "critic",
  });
  assert.equal(r.data.withinGuarantee, true);
  assert.equal(r.data.performance, "preferred policy");
});
test("an identical retry returns the original reply, later too", async () => {
  const p = "api/show/" + name("retry"),
    body = { action: "open", version: 0, key: key() };
  const a = await call(p, { as: "director", body });
  await play(name("retry"), premiere.slice(1, 3), 1);
  const b = await call(p, { as: "director", body });
  assert.equal(b.status, 201);
  assert.deepEqual(
    [b.data.version, b.data.phase, b.data.replayed],
    [1, "Live", true],
  );
  assert.deepEqual(b.data.cells, a.data.cells);
  assert.equal((await call(p, { as: "critic" })).data.version, 3);
});
test("a key reused with another outcome is a conflict", async () => {
  const s = name("key"),
    k = key();
  await play(s, premiere.slice(0, 2));
  const body = { action: "record", version: 2, key: k, stall: 0 };
  assert.equal(
    (await call("api/show/" + s, { as: "operator", body })).status,
    201,
  );
  assert.equal(
    (
      await call("api/show/" + s, {
        as: "operator",
        body: { ...body, stall: -1 },
      })
    ).status,
    409,
  );
});
test("only one of twelve simultaneous openings is accepted", async () => {
  const all = await Promise.all(
    Array.from({ length: 12 }, () =>
      call("api/show/" + name("race"), {
        as: "director",
        body: { action: "open", version: 0, key: key() },
      }),
    ),
  );
  assert.equal(all.filter((r) => r.status === 201).length, 1);
  assert.equal(all.filter((r) => r.status === 409).length, 11);
  assert.equal(
    (await call("api/show/" + name("race") + "/events", { as: "critic" })).data
      .length,
    1,
  );
});
test("a pending frame cannot be replaced, and a refusal changes nothing", async () => {
  const s = name("pend");
  await play(s, premiere.slice(0, 2));
  assert.equal(
    (
      await call("api/show/" + s, {
        as: "director",
        body: { action: "queue", version: 2, key: key(), target: [0, 2, 16] },
      })
    ).status,
    409,
  );
  const now = (await call("api/show/" + s, { as: "critic" })).data;
  assert.deepEqual(
    [now.version, now.phase, now.pending],
    [2, "Pending", [3, 5, 16]],
  );
});
test("an instruction that one stall would ruin is refused", async () => {
  const s = name("risk");
  await play(s, [{ action: "open" }]);
  const r = await call("api/show/" + s, {
    as: "director",
    body: { action: "queue", version: 1, key: key(), target: [0, 2, 16] },
  });
  assert.equal(r.status, 409);
  assert.match(r.data.message, /Refused/);
});
test("history shows the requested version whatever was read before", async () => {
  const s = name("full"),
    p = "api/show/" + s;
  for (const port of ports) {
    await call(p, { as: "critic", port });
    const v2 = (await call(p + "?at=2", { as: "critic", port })).data;
    assert.deepEqual([v2.version, v2.phase, v2.latest], [2, "Pending", 19]);
    assert.equal(
      (await call(p + "?at=0", { as: "critic", port })).data.phase,
      "Dark",
    );
  }
  for (const bad of ["20", "-1", "x", ""])
    assert.equal((await call(p + "?at=" + bad, { as: "critic" })).status, 400);
});
test("the wall at the second beat keeps the first beat's shadow", async () => {
  const s = (await call("api/show/" + name("full") + "?at=7", { as: "critic" }))
    .data;
  assert.deepEqual(s.prior, [3, 5, 16]);
  assert.deepEqual(s.wall.visible, [1, 3, 6, 8]);
});
test("a preview explores a stall without moving the show", async () => {
  const s = name("peek");
  await play(s, [{ action: "open" }]);
  const r = await call("api/show/" + s + "/check", {
    as: "critic",
    body: { target: [3, 5, 16], stall: 0 },
  });
  assert.deepEqual(r.data.frame.cells, [0, 5, 16]);
  assert.equal(
    (
      await call("api/show/" + s + "/check", {
        as: "critic",
        body: { target: [3, 5, 16], extra: 1 },
      })
    ).status,
    400,
  );
  assert.equal((await call("api/show/" + s, { as: "critic" })).data.version, 1);
});
test("signing out is honoured by every replica", async () => {
  const t = (
    await call("login", {
      body: { name: "critic", password: password("critic") },
    })
  ).data.token;
  assert.equal(
    (await call("logout", { token: t, body: {}, port: ports[0] })).status,
    201,
  );
  for (const port of ports)
    assert.equal((await call("api/score", { token: t, port })).status, 401);
});
test("an impossible score cannot open; its concession makes a linked show", async () => {
  const score = structuredClone(require("../data/orbit.json"));
  score.cues[0].tick = 1;
  const s = name("matinee"),
    fixed = name("matinee-fixed");
  assert.equal(
    (await call("api/scores", { as: "critic", body: { score, show: s } }))
      .status,
    403,
  );
  assert.equal(
    (await call("api/scores", { as: "director", body: { score, show: s } }))
      .status,
    201,
  );
  assert.equal(
    (
      await call("api/show/" + s, {
        as: "director",
        body: { action: "open", version: 0, key: key() },
      })
    ).status,
    409,
  );
  const r = await call("api/show/" + s + "/concession", {
    as: "director",
    body: { show: fixed },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.edits.length, 6);
  const now = (await call("api/show/" + fixed, { as: "critic" })).data;
  assert.equal(now.parent, s);
  await play(fixed, [{ action: "open" }]);
  assert.deepEqual(
    (await call("api/score?show=" + s, { as: "critic" })).data.cues,
    score.cues,
  );
});
test("a malformed score lists its problems", async () => {
  const r = await call("api/scores", {
    as: "director",
    body: {
      show: name("odd"),
      score: {
        title: "x",
        home: [0, 0],
        blocked: [],
        seal: [],
        haze: [1],
        cues: [],
      },
    },
  });
  assert.equal(r.status, 400);
  assert.ok(r.data.message.length >= 3);
});
test("offline and service probabilities agree", async () => {
  const { probability } = require("../dist/stage"),
    rows = require("../data/studio.json").slice(0, 50);
  const m = (await call("api/score", { as: "critic" })).data.model;
  for (const r of rows)
    assert.ok(Math.abs(probability(r, m) - probability(r)) < 1e-12);
});
test(
  "two connections: the same show waits, another does not",
  { skip },
  async () => {
    const { Client } = require("pg");
    const c = new Client({ connectionString: url });
    await c.connect();
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      name("held"),
    ]);
    const open = (s) =>
      call("api/show/" + s, {
        as: "director",
        body: { action: "open", version: 0, key: key() },
      });
    const waiting = open(name("held")),
      t = Date.now();
    assert.equal((await open(name("free"))).status, 201);
    assert.ok(Date.now() - t < 1500, "an unrelated show is not blocked");
    assert.equal((await waiting).status, 503, "the wait is bounded");
    await c.query("ROLLBACK");
    assert.equal((await open(name("held"))).status, 201);
    await c.end();
  },
);
test("PostgreSQL refuses to edit the journal", { skip }, async () => {
  const { Client } = require("pg");
  const c = new Client({ connectionString: url });
  await c.connect();
  await assert.rejects(
    c.query("UPDATE decision SET actor = 'critic'"),
    /history/,
  );
  await assert.rejects(c.query("DELETE FROM decision"), /history/);
  await c.end();
});
test(
  "a replaced replica still has the accepted journal",
  { skip },
  async () => {
    children[1].kill();
    await new Promise((r) => setTimeout(r, 300));
    await launch(ports[1]);
    assert.equal(
      (await call("api/show/" + name("full"), { as: "critic", port: ports[1] }))
        .data.version,
      19,
    );
  },
);
test("decisions continue without Redis", { skip }, async () => {
  await launch(3313, { REDIS_URL: "redis://127.0.0.1:1" });
  const r = await call("api/show/" + name("nocache"), {
    as: "director",
    port: 3313,
    body: { action: "open", version: 0, key: key() },
  });
  assert.equal(r.status, 201);
  assert.equal(
    (await call("api/show/" + name("nocache"), { as: "critic", port: 3313 }))
      .data.version,
    1,
  );
});
test("sessions expire", async () => {
  await launch(3314, { SESSION_SECONDS: 1, DB_FILE: "expiry.sqlite" });
  const t = (
    await call("login", {
      port: 3314,
      body: { name: "critic", password: password("critic") },
    })
  ).data.token;
  await new Promise((r) => setTimeout(r, 1500));
  const r = await call("api/score", { port: 3314, token: t });
  assert.deepEqual([r.status, r.data.message], [401, "Session expired"]);
  rmSync("expiry.sqlite", { force: true });
});
