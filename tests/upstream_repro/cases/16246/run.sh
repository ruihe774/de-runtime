#!/bin/bash
# Case 16246: fetch reader.closed hangs when the connection is closed.
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
PORT=18443
echo "\$ $BIN --version"; "$BIN" --version; echo
one() { # mode script
  mode="$1"; script="$2"
  timeout 20s python3 -I server.py "$PORT" "$mode" >/dev/null 2>&1 &
  SRV=$!
  sleep 0.4
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### server mode=$mode, script=$script"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN run --no-prompt --allow-net=127.0.0.1:$PORT $script http://127.0.0.1:$PORT/"
  DE_RUNTIME_DIR="$d" timeout 15s "$BIN" run --no-prompt --allow-net=127.0.0.1:"$PORT" "$script" "http://127.0.0.1:$PORT/" 2>&1
  echo "exit=$?"
  kill "$SRV" 2>/dev/null
  wait "$SRV" 2>/dev/null
  echo
}
one truncated closed_hang.js      # repro: reader.closed never settles
one truncated read_then_closed.js # companion: reading surfaces the truncation
one complete  closed_hang.js      # control: no read, closed also unsettled
one complete  read_then_closed.js # control: full body reads to done=true
true
