# Parallax

Rehearsal and performance system for the fictional shadow tower. CS-301L final examination, roll number 241802.

## Run it without Docker

Node.js 22.12 or later is needed. No database has to be installed: this profile keeps one local file.

    npm ci
    npm run build
    npm start

Open http://127.0.0.1:3000 in three separate browser windows or profiles and use the same show name on each.

| Desk     | Local password | Does                                          |
| -------- | -------------- | --------------------------------------------- |
| director | director-local | opens, queues targets, submits, writes scores |
| operator | operator-local | records what really happened                  |
| critic   | critic-local   | verifies and publishes                        |

For The Ferryman, stop the server and start it with `SCORE=tide DB_FILE=tide.sqlite npm start` (PowerShell: `$env:SCORE="tide"; $env:DB_FILE="tide.sqlite"; npm start`).

## Run the full stack

Docker with Compose v2 is needed.

    node scripts/setup.cjs
    docker build -t parallax:local .
    docker compose up -d --no-build
    docker compose ps

Passwords are in the generated `.env`. The application is at http://127.0.0.1:8080, Prometheus at :9090 and Grafana at :3100 (user admin, `GRAFANA_PASSWORD`).

## Commands

| Command                                                                  | Result                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `npm test`                                                               | all tests; set `TEST_DATABASE_URL` and `TEST_REDIS_URL` to use real PostgreSQL and Redis |
| `npm run train`, `npm run evaluate`                                      | lighting model and its final figures                                                     |
| `node scripts/certify.cjs data/orbit.json exports/c.json`                | exports the policy certificate                                                           |
| `node scripts/verify.cjs exports/c.json data/orbit.json data/model.json` | checks it without the planner                                                            |
| `node scripts/concession.cjs data/orbit.json --matinee`                  | smallest set of pixel edits                                                              |
| `node scripts/field.cjs data/premiere.json premiere`                     | plays a command file, exports its journal                                                |
| `node scripts/replay.cjs exports/premiere.json 4`                        | rebuilds version 4 from the journal                                                      |
| `node scripts/reconcile.cjs`                                             | replays every show in `DATABASE_URL`                                                     |
| `node scripts/load.cjs`                                                  | 1,000-operation workload                                                                 |
| `node scripts/cases.cjs`                                                 | the comparisons in the report                                                            |
| `bash ops/evidence.sh`                                                   | distributed exercises against the running stack                                          |

## Where things are

- `src/stage.ts` geometry, motion, cost. `src/planner.ts` guaranteed policy, certificates, smallest edits.
- `src/show.ts` roles and phases. `src/store.ts` PostgreSQL and Redis. `src/main.ts` HTTP. `src/worker.ts` planning thread. `src/migrations.ts` schema.
- `web` React client. `scripts/verify.cjs` independent verifier. `tests` automated checks. `ops` deployment.
- `docs` operations guide, decisions, AI use and work record. `evidence` recorded results.
