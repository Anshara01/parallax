-- psql "$DATABASE_URL" -f scripts/query-plan.sql   (use a scratch database)
-- 5,000 shows with 20 decisions each, rolled back at the end.
BEGIN;
INSERT INTO show (id, score, version, state)
  SELECT 'load-' || g, (SELECT id FROM score_sheet LIMIT 1), 20, '{}' FROM generate_series(1, 5000) g;
INSERT INTO decision (show, version, actor, key, command, snapshot, score, model, at)
  SELECT 'load-' || g, v, 'director', 'k' || v, '{}', repeat('x', 300),
         (SELECT id FROM score_sheet LIMIT 1), 'synthetic', now()::text
  FROM generate_series(1, 5000) g, generate_series(1, 20) v;
ANALYZE decision;
\echo With the unique index on (show, version):
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision WHERE show = 'load-2500' ORDER BY version;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision WHERE show = 'load-2500' AND version = 11;
\echo Cost of recording one event with the indexes:
EXPLAIN (ANALYZE, BUFFERS) INSERT INTO decision (show, version, actor, key, command, snapshot, score, model, at)
  VALUES ('load-2500', 21, 'director', 'k21', '{}', 'x', (SELECT id FROM score_sheet LIMIT 1), 'synthetic', 'now');
\echo The same lookup when indexes are not allowed:
SET LOCAL enable_indexscan = off; SET LOCAL enable_bitmapscan = off;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision WHERE show = 'load-2500' ORDER BY version;
ROLLBACK;
