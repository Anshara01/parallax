#!/usr/bin/env bash
# IMAGE=<immutable reference> TARGET=staging|examination bash ops/release.sh
# Applies migrations, starts the image, proves it with a full rehearsal and
# returns to the previous image if any step fails.
set -uo pipefail
: "${IMAGE:?provide an immutable image reference}" "${TARGET:?staging or examination}"
DIR="${RELEASE_DIR:-$HOME/parallax-releases}/$TARGET"
mkdir -p "$DIR"
case "$TARGET" in
  staging) export EDGE_PORT=8180 PROMETHEUS_PORT=9190 GRAFANA_PORT=3200 ;;
  examination) export EDGE_PORT=8280 PROMETHEUS_PORT=9290 GRAFANA_PORT=3300 ;;
  *) echo "unknown target"; exit 2 ;;
esac
# Each environment keeps its own secrets outside the repository.
[ -f "$DIR/.env" ] || (cd "$DIR" && node "$OLDPWD/scripts/setup.cjs")
stack() { docker compose -p "parallax-$TARGET" --env-file "$DIR/.env" "$@"; }
previous=$(cat "$DIR/active" 2>/dev/null || true)
launch() {
  export IMAGE="$1"
  timeout 180 docker compose -p "parallax-$TARGET" --env-file "$DIR/.env" up -d --no-build || return 1
  for _ in $(seq 30); do curl -fsS "http://127.0.0.1:$EDGE_PORT/health" > /dev/null 2>&1 && break; sleep 1; done
  echo "health: $(curl -fsS "http://127.0.0.1:$EDGE_PORT/health")" || return 1
  BASE_URL="http://127.0.0.1:$EDGE_PORT" node --env-file="$DIR/.env" scripts/rehearsal.cjs || return 1
}
docker image inspect "$IMAGE" > /dev/null 2>&1 || docker pull "$IMAGE" || exit 1
if launch "$IMAGE"; then
  echo "$IMAGE" > "$DIR/active"
  echo "$(date -u +%FT%TZ) $TARGET now runs $IMAGE" | tee -a "$DIR/history"
else
  echo "$(date -u +%FT%TZ) $TARGET refused $IMAGE" | tee -a "$DIR/history"
  [ -n "$previous" ] && launch "$previous" && echo "$(date -u +%FT%TZ) $TARGET returned to $previous" | tee -a "$DIR/history"
  exit 1
fi
