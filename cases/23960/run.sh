#!/bin/bash
# Case 23960: TLS read of a peer that closes without close_notify.
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
echo "\$ $BIN --version"; "$BIN" --version
echo "\$ openssl verify -CAfile ca.pem cert.pem"; openssl verify -CAfile ca.pem cert.pem
echo
one() { # port mode script
  port="$1"; mode="$2"; script="$3"
  timeout 20s python3 -I server.py "$port" "$mode" >/dev/null 2>./server-"$mode".err &
  SRV=$!
  sleep 0.5
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### TLS server mode=$mode (127.0.0.1:$port), $script"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN run --no-prompt --allow-net=127.0.0.1:$port --cert=./ca.pem $script $port"
  DE_RUNTIME_DIR="$d" timeout 15s "$BIN" run --no-prompt --allow-net=127.0.0.1:"$port" --cert=./ca.pem "$script" "$port" 2>&1
  echo "exit=$?"
  kill "$SRV" 2>/dev/null
  wait "$SRV" 2>/dev/null
  echo
}
one 18561 abrupt read_loop.js
one 18562 clean  read_loop.js
one 18563 abrupt pipe_to.js
one 18564 clean  pipe_to.js
true
