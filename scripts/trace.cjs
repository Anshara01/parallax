// Sends one decision and prints the request id that links it to the logs.
const { login } = require("./rehearsal.cjs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
(async () => {
  const token = await login("director"),
    show = "trace-" + Date.now(),
    key = crypto.randomUUID();
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + token,
  };
  const r = await fetch(base + "/api/show/" + show, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "open", version: 0, key }),
  });
  const [row] = await (
    await fetch(base + "/api/show/" + show + "/events", { headers })
  ).json();
  console.log(
    JSON.stringify(
      {
        show,
        request: r.headers.get("x-request-id"),
        replica: r.headers.get("x-node"),
        status: r.status,
        key,
        journal: {
          seq: row.seq,
          version: row.version,
          key: row.key,
          at: row.at,
        },
      },
      null,
      2,
    ),
  );
})();
