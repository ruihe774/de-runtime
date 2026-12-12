#!/usr/bin/env bash
# Runs the loopback server and the de-runtime client, then stops the server.
set -u
CASE_DIR=$(cd -- "$(dirname -- "$0")" && pwd)
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$CASE_DIR" || exit 1
rm -f port.txt requests.log
mkdir -p cache
python3 -I "$CASE_DIR/server.py" "$CASE_DIR/port.txt" "$CASE_DIR/requests.log" >"$CASE_DIR/server.out" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null' EXIT
for _ in $(seq 1 50); do
  [ -s "$CASE_DIR/port.txt" ] && break
  sleep 0.1
done
PORT=$(cat "$CASE_DIR/port.txt")
DE_RUNTIME_DIR="$CASE_DIR/cache" timeout 20s "$BIN" run --no-config --no-prompt \
  --allow-net="127.0.0.1:$PORT" "$CASE_DIR/client.js" "$PORT"
