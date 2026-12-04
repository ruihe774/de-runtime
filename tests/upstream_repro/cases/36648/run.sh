#!/usr/bin/env bash
# Runs the worker-permission case twice: without the broker (worker read:false
# is enforced) and with an allow-all broker (the same worker reads the file).
set -u
CASE_DIR=$(cd -- "$(dirname -- "$0")" && pwd)
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$CASE_DIR" || exit 1
printf 'secret-content\n' >"$CASE_DIR/secret.txt"
rm -f broker.sock broker_requests.log

echo "== baseline: no broker =="
mkdir -p cache_baseline
DE_RUNTIME_DIR="$CASE_DIR/cache_baseline" timeout 20s "$BIN" run --no-config --no-prompt \
  --unstable-worker-options "$CASE_DIR/worker_read.js" "$CASE_DIR/secret.txt"
echo "baseline exit=$?"

echo "== broker: allow-all =="
mkdir -p cache_broker
python3 -I "$CASE_DIR/broker.py" "$CASE_DIR/broker.sock" "$CASE_DIR/broker_requests.log" >"$CASE_DIR/broker.err" 2>&1 &
BROKER_PID=$!
trap 'kill "$BROKER_PID" 2>/dev/null; wait "$BROKER_PID" 2>/dev/null' EXIT
for _ in $(seq 1 50); do
  [ -S "$CASE_DIR/broker.sock" ] && break
  sleep 0.1
done
DENO_PERMISSION_BROKER_PATH="$CASE_DIR/broker.sock" \
  DE_RUNTIME_DIR="$CASE_DIR/cache_broker" timeout 20s "$BIN" run --no-config --no-prompt \
  --unstable-worker-options "$CASE_DIR/worker_read.js" "$CASE_DIR/secret.txt"
echo "broker exit=$?"
echo "== broker requests =="
cat "$CASE_DIR/broker_requests.log"
