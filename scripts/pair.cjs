// A stand-in for the Compose stack on a machine without Docker.
// DATABASE_URL=... [REDIS_URL=...] node scripts/pair.cjs
// Two API processes share the database behind one address, port 8080.
// SIGUSR1 stops the west replica, SIGUSR2 starts it again.
const http = require("node:http"),
  { spawn } = require("node:child_process");
const names = ["east", "west"],
  ports = [3401, 3402],
  kids = [];
const launch = (i) =>
  (kids[i] = spawn("node", ["dist/main.js"], {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: ports[i],
      NODE_NAME: names[i],
      JWT_SECRET:
        process.env.JWT_SECRET || "local-pair-signing-key-0123456789-abcdef",
      DIRECTOR_PASSWORD: process.env.DIRECTOR_PASSWORD || "director-local",
      OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD || "operator-local",
      CRITIC_PASSWORD: process.env.CRITIC_PASSWORD || "critic-local",
    },
  }));
launch(0);
launch(1);
process.on("SIGUSR1", () => kids[1].kill("SIGKILL"));
process.on("SIGUSR2", () => launch(1));
for (const s of ["SIGINT", "SIGTERM"])
  process.on(s, () => {
    kids.forEach((k) => k.kill());
    process.exit();
  });
let turn = 0;
http
  .createServer((req, res) => {
    const body = [];
    req
      .on("data", (d) => body.push(d))
      .on("end", () => {
        const first = turn++ % 2;
        const pass = (i, retry) => {
          const up = http.request(
            {
              host: "127.0.0.1",
              port: ports[i],
              path: req.url,
              method: req.method,
              headers: req.headers,
            },
            (r) => {
              res.writeHead(r.statusCode, r.headers);
              r.pipe(res);
              r.on("error", () => res.destroy());
            },
          );
          up.on("error", (e) => {
            // Only a refused connection proves that the request was not delivered.
            if (retry && e.code === "ECONNREFUSED") return pass(1 - i, false);
            if (!res.headersSent) res.writeHead(502).end();
          });
          up.end(Buffer.concat(body));
        };
        pass(first, true);
      });
  })
  .listen(8080, "127.0.0.1", () => console.log("http://127.0.0.1:8080"));
