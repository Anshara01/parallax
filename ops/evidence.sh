#!/usr/bin/env bash
# Runs the distributed-service exercises against the Compose stack and keeps
# what they printed in evidence/stack. Needs Docker; contains no secrets.
set -euo pipefail
OUT=evidence/stack; mkdir -p "$OUT"
export BASE_URL=http://127.0.0.1:8080
run() { node --env-file=.env "$@"; }
sql() { docker compose exec -T db psql -U stage -d stage "$@"; }
docker compose ps > "$OUT/services.txt"
for _ in $(seq 8); do curl -sSD - -o /dev/null $BASE_URL/health | grep -iE 'x-node|x-release' | tr -d '\r' | paste -sd' '; done > "$OUT/distribution.txt"
echo "== healthy"; run scripts/load.cjs --out "$OUT/healthy.json" | tee "$OUT/healthy-summary.json"
echo "== one replica lost"; run scripts/load.cjs --out "$OUT/interrupted.json" \
  --stop "docker compose kill west" --start "docker compose up -d --no-deps west" | tee "$OUT/interrupted-summary.json"
echo "== cache"; run scripts/cache.cjs | tee "$OUT/cache.txt"
echo "== cache unavailable"; docker compose stop cache
run scripts/cache.cjs | tee "$OUT/cache-unavailable.txt"; docker compose up -d --wait cache
echo "== alert"; docker compose stop west; sleep 40
curl -fsS http://127.0.0.1:9090/api/v1/alerts | tee "$OUT/alert-firing.json"; echo
docker compose up -d --no-deps west; sleep 30
curl -fsS http://127.0.0.1:9090/api/v1/alerts | tee "$OUT/alert-recovered.json"; echo
echo "== database unavailable"; docker compose stop db
curl -sS -o /dev/stdout -w ' %{http_code}\n' $BASE_URL/health | tee "$OUT/database-unavailable.txt" || true
docker compose start db; sleep 8
echo "== restore"; docker compose exec -T db pg_dump -U stage stage > /tmp/backup.sql
sql -c "CREATE DATABASE restored" ; docker compose exec -T db psql -q -U stage -d restored < /tmp/backup.sql > /dev/null
for d in stage restored; do docker compose run --rm --no-deps -T -e D=$d east sh -c \
  'DATABASE_URL=$(echo $DATABASE_URL | sed "s#/stage\$#/$D#") node scripts/reconcile.cjs'; done | tee "$OUT/restore.txt"
echo "== one decision followed"; run scripts/trace.cjs > /tmp/trace.json; cat /tmp/trace.json > "$OUT/trace.txt"
id=$(node -p "JSON.parse(require('fs').readFileSync('/tmp/trace.json')).request")
{ echo "edge log:"; docker compose logs --no-log-prefix edge | grep "$id"; echo "replica log:"; docker compose logs --no-log-prefix east west | grep "$id"; } >> "$OUT/trace.txt"
for q in 'up{job="parallax"}' 'sum by (replica) (parallax_http_seconds_count)' 'sum by (result) (parallax_cache_reads_total)' 'sum by (action) (parallax_decisions_total)'; do
  echo "$q"; curl -fsS --get --data-urlencode "query=$q" http://127.0.0.1:9090/api/v1/query; echo; done > "$OUT/metrics.txt"
run scripts/dashboard.cjs "$OUT/grafana.png" || echo "dashboard picture skipped"
