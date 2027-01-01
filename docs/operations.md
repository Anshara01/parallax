# Operations guide

## Accepting a command

1. The guard checks the token, and that it was not signed out. The DTO rejects unknown or misplaced fields (400).
2. The planner answers, on its own thread, whether the instruction survives every stall. The answer belongs to one stored version, and a stored version never changes.
3. One transaction takes the locks in this order: an advisory lock on the show name, then the show row. The name lock also works before the show has a row. Waiting stops after 3 seconds with 503.
4. The same key from the same actor with the same content returns the original reply. Different content is 409. A stale version is 409.
5. State, journal row and version commit together. Another show uses another lock, so it is not delayed.

## Cache

- Key `view:<show>:<version>:<score>`, kept 300 seconds.
- The current version is always read from PostgreSQL. Only views that can no longer change are cached, so nothing needs to be invalidated and an acknowledged decision is never hidden.
- Without Redis, every read uses PostgreSQL. Decisions are unaffected. `parallax_cache_reads_total{result="unavailable"}` counts these reads.
- Without PostgreSQL the service answers 503. An unopened show answers 200 with phase Dark and version 0.

## What must survive a restart

Sufficient: the score sheets, the opening they define, and the journal (version, key, actor, action, target or stall, model). Everything else can be worked out again: poses, both wall frames, costs, the unused stall, the policy and the cache. `show.state` and `decision.snapshot` are kept for speed and for comparison. `scripts/reconcile.cjs` proves it by replaying a restored copy.

If the process stops between a queue and its outcome, version n shows the pending target. Only the operator can continue. If the queue command arrives again it returns its original reply and changes nothing.

## Upgrade and rollback

`node dist/migrate.js` runs as its own step before the API starts, and the API refuses to start on an older database. Rolling back to an earlier image of this project needs no schema change. Returning to the supplied starter does not work with the new columns; restore the backup taken before the upgrade.

Starter shows that contain a stall may report a divergence after upgrade, because the starter charged the wrong focus for a stalled beat. This is reported, not hidden.

## Alerts

| Alert           | Condition                                        | Look at                                       | First response                   | Recovered when                            |
| --------------- | ------------------------------------------------ | --------------------------------------------- | -------------------------------- | ----------------------------------------- |
| RedundancyLost  | fewer than 2 replicas up for 15 s                | Replica health, `docker compose ps`           | `docker compose up -d east west` | both up, both seen in `X-Node`            |
| AudienceWaiting | read p95 above 500 ms, or over 1% 5xx, for 1 min | p95 latency, failure rate, logs by request id | check PostgreSQL, then the cache | p95 below 300 ms and under 0.5% for 2 min |

## Follow one decision

Every reply carries `X-Request-Id` and `X-Node`. Search that id in the edge log and the replica log. The replica also logs the show and version, which locate the journal row. Passwords and tokens are never logged.

## Changing things during the demonstration

- A cue or any other part of a score: score page, edit, create the show. Or edit a copy of `data/orbit.json` and run `certify` and `verify`.
- A fixed lighting model: replace `data/model.json` and restart. `w` and `kind` are the only required fields besides `version`.
- Session length: `SESSION_SECONDS=20`.
