// End-to-end journeys in a real browser against one running server.
const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict");
const { spawn } = require("node:child_process"),
  { rmSync, mkdirSync } = require("node:fs");
const { chromium } = require("playwright-core");
const executablePath = process.env.CHROME || "/usr/bin/google-chrome";
const base = "http://127.0.0.1:3321",
  shots = process.env.SHOTS;
let server, browser;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function start(extra = {}) {
  server = spawn("node", ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: 3321,
      DB_FILE: "browser.sqlite",
      DATABASE_URL: "",
      REDIS_URL: "",
      JWT_SECRET: "b".repeat(40),
      ...extra,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(base + "/health").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await wait(100);
  }
  throw Error("no server");
}
const stop = async () => {
  server.kill();
  await wait(400);
};
before(async () => {
  rmSync("browser.sqlite", { force: true });
  await start();
  browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox", "--no-proxy-server"],
  });
  if (shots) mkdirSync(shots, { recursive: true });
});
after(async () => {
  await browser?.close();
  await stop();
  rmSync("browser.sqlite", { force: true });
});
/** One isolated desk, like a separate browser profile. */
async function desk(role, path, width = 1200) {
  const page = await (
    await browser.newContext({ viewport: { width, height: 900 } })
  ).newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(base + path);
  await signIn(page, role);
  return page;
}
async function signIn(page, role) {
  await page.getByLabel("Desk").selectOption(role);
  await page.getByLabel("Password").fill(role + "-local");
  await page.getByRole("button", { name: "Sign in" }).click();
}
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const reads = (p, id, text) =>
  p.waitForFunction(
    ([i, t]) => document.querySelector(`[data-testid=${i}]`)?.textContent === t,
    [id, text],
    { timeout: 10000 },
  );
const snap = (p, n) =>
  shots && p.screenshot({ path: shots + "/" + n + ".png", fullPage: true });

test("three desks take The Twins from opening to publication", async () => {
  const d = await desk("director", "/show/gala/stage"),
    o = await desk("operator", "/show/gala/stage"),
    c = await desk("critic", "/show/gala/journal");
  await click(d, "Open the show");
  await reads(d, "phase", "Live");
  for (let beat = 1; beat <= 8; beat++) {
    await click(d, "Use the preferred move");
    await d.getByText(/^Preferred:/).waitFor();
    await click(d, "Queue for the operator");
    // The operator sees the pending target without the director's browser.
    await o
      .getByText("Waiting for the outcome of beat " + beat)
      .waitFor({ timeout: 10000 });
    if (beat === 1) await snap(o, "operator-pending");
    await click(o, beat === 5 ? "Stall of B" : "All moved");
    await reads(d, "version", String(1 + 2 * beat));
    if (beat === 6) await snap(d, "director-stage");
  }
  await click(d, "Submit for review");
  await reads(c, "phase", "Review");
  await c.getByRole("link", { name: "stage" }).click();
  await click(c, "Publish");
  await reads(c, "phase", "Published");
  await c.getByRole("link", { name: "journal" }).click();
  await click(c, "Verify and write the report");
  await c.getByText("replayed without divergence").waitFor();
  assert.equal(await c.getByText("preferred policy").count(), 1);
  await snap(c, "critic-report");
  for (const p of [d, o, c]) assert.deepEqual(p.errors, []);
});
test("a pinned version and its address survive a reload and live changes", async () => {
  const p = await desk("critic", "/show/gala/stage?at=3");
  await reads(p, "version", "3 of 19");
  await p.reload();
  await reads(p, "version", "3 of 19");
  await p.getByRole("button", { name: /^Cell 3 .*cube A/ }).click();
  await p.getByText(/Cube A casts East 0/).waitFor();
  await click(p, "Next");
  await reads(p, "version", "5 of 19");
  assert.match(p.url(), /at=5$/);
  await click(p, "Live");
  await reads(p, "phase", "Published");
});
test("a lost reply is retried with the same key and counts once", async () => {
  const p = await desk("director", "/show/lost/stage");
  await p.getByRole("button", { name: "Open the show" }).waitFor();
  let keys = [];
  await p.route("**/api/show/lost", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    keys.push(r.request().postDataJSON().key);
    if (keys.length > 1) return r.continue();
    await r.fetch(); // the server accepts it
    await r.abort(); // but the answer never arrives
  });
  await click(p, "Open the show");
  await p.getByText("The reply was lost").waitFor();
  await click(p, "Retry the same command");
  await p.getByText(/already been recorded/).waitFor();
  await reads(p, "version", "1");
  assert.equal(keys[0], keys[1]);
});
test("a private preview of a stall leaves the live show alone", async () => {
  const p = await desk("critic", "/show/lost/stage");
  await p.getByRole("combobox", { name: "Cube A" }).selectOption("3");
  await p.getByLabel("Preview outcome").selectOption("0");
  await click(p, "Preview privately");
  await p.getByText("The live show has not moved").waitFor();
  await p.getByText("realised 0, 2, 16").waitFor();
  await reads(p, "version", "1");
  await snap(p, "private-preview");
});
test("the matinee is refused and its concession opens as a new show", async () => {
  const p = await desk("director", "/show/matinee-source/score");
  await p.getByLabel("Beat", { exact: true }).first().fill("1");
  await p.getByLabel("Name of the new show").fill("matinee");
  await click(p, "Create the show and analyse it");
  await p
    .getByText("This score cannot be guaranteed")
    .waitFor({ timeout: 15000 });
  await snap(p, "matinee-impossible");
  await p.getByRole("link", { name: "score", exact: true }).click();
  await click(p, "Find the concession");
  await p.getByText("6 edits").waitFor({ timeout: 20000 });
  await snap(p, "matinee-concession");
  await p.getByLabel("Name of the new show").first().fill("matinee-two");
  await click(p, "Accept as a new revision");
  await p.getByText(/Revised from/).waitFor({ timeout: 20000 });
  await p
    .getByText(/Whatever the operator reports/)
    .waitFor({ timeout: 15000 });
  await snap(p, "policy");
  assert.deepEqual(p.errors, []);
});
test("the caretaker's photograph changes with the operator's receipt", async () => {
  const p = await desk("critic", "/caretaker");
  await p.getByText("The seal appears.").waitFor();
  await snap(p, "caretaker");
  await p.getByLabel("What the operator reported").selectOption("0");
  await p.getByText("No seal appears.").waitFor();
});
test("a phone screen has no sideways scrolling", async () => {
  const p = await desk("director", "/show/gala/stage", 375);
  await reads(p, "phase", "Published");
  for (const t of ["stage", "score", "policy", "journal"]) {
    await p.getByRole("link", { name: t, exact: true }).click();
    await wait(500);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      t,
    );
    if (t === "stage") await snap(p, "phone");
  }
});
test("offline and expired sessions are shown, and the view returns", async () => {
  await stop();
  await start({ SESSION_SECONDS: 4 });
  const p = await desk("critic", "/show/gala/stage?at=5");
  await reads(p, "version", "5 of 19");
  await p.getByText("Session expired").waitFor({ timeout: 12000 });
  await signIn(p, "critic");
  await reads(p, "version", "5 of 19");
  await p.context().setOffline(true);
  await p.getByText("offline, last known").waitFor({ timeout: 10000 });
});
