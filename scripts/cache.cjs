// Cold read, warm read, then a read straight after an accepted decision.
const { login, request } = require("./rehearsal.cjs");
(async () => {
  const d = await login("director"),
    show = "cache-" + Date.now(),
    path = "api/show/" + show;
  const time = async (name) => {
    const t = performance.now(),
      s = await request(path, d);
    console.log(
      name.padEnd(26),
      "version",
      s.version,
      (performance.now() - t).toFixed(2) + " ms",
    );
  };
  await time("cold read");
  await time("warm read");
  const s = await request(path, d, {
    action: "open",
    version: 0,
    key: crypto.randomUUID(),
  });
  console.log("decision acknowledged      version", s.version);
  await time("first read after decision");
  await time("warm read again");
})();
