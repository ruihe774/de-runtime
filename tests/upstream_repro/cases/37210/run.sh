#!/usr/bin/env bash
# Orchestrates the issue 37210 check: slow consumer (reported defect) and a
# fast-consumer control, both on loopback with a bounded 128 MiB upload.
set -u
BIN=${BIN:-/mnt/workspace/de-runtime/target/debug/de-runtime}
D=$(cd "$(dirname "$0")" && pwd)

run_case() {
  local rate=$1 total=$2 label=$3
  local cache_s="$D/.deno_dir_${label}_server"
  local cache_c="$D/.deno_dir_${label}_client"
  local slog="$D/server_${label}.log"
  rm -rf "$cache_s" "$cache_c" "$slog"
  (cd "$D" && exec env DE_RUNTIME_DIR="$cache_s" timeout 45s "$BIN" run \
    --no-prompt --allow-net=127.0.0.1 repro.js server 0 "$rate" "$total" > "$slog" 2>&1) &
  local SPID=$!
  for _ in $(seq 1 300); do grep -q LISTENING "$slog" 2>/dev/null && break; sleep 0.05; done
  local PORT
  PORT=$(awk '/LISTENING/{print $2}' "$slog")
  local CPID
  CPID=$(pgrep -P "$SPID" | head -1)
  local BASE
  BASE=$(awk '/VmRSS/{print $2}' "/proc/$CPID/status" 2>/dev/null)
  echo "== $label: rate=${rate}MiB/s total=${total}MiB port=$PORT server_pid=$CPID baseRSS_kb=${BASE:-?}"
  local sampler=""
  if [ -n "${BASE:-}" ]; then
    ( max=$BASE; while kill -0 "$CPID" 2>/dev/null; do
        rss=$(awk '/VmRSS/{print $2}' "/proc/$CPID/status" 2>/dev/null)
        if [ -n "$rss" ] && [ "$rss" -gt "$max" ]; then max=$rss; fi
        sleep 0.1
      done
      echo "server_max_rss_kb=$max baseline_kb=$BASE delta_kb=$((max-BASE))" ) &
    sampler=$!
  fi
  DE_RUNTIME_DIR="$cache_c" timeout 40s "$BIN" run --no-prompt --allow-net=127.0.0.1 \
    "$D/repro.js" client "$PORT" "$total"
  echo "client_exit=$?"
  kill "$SPID" 2>/dev/null
  wait "$SPID" 2>/dev/null
  [ -n "$sampler" ] && wait "$sampler" 2>/dev/null
  echo "-- server log ($label):"
  cat "$slog"
}

run_case 8 128 slow-consumer
run_case 256 128 fast-consumer-control
