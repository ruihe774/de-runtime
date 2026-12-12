#!/bin/bash
# Bounded local benchmark for issue 16523.
# Runs line-echo servers on loopback and measures echoed lines/sec with client.py.
set -u
cd "$(dirname "$0")"
BIN=${BIN:-/mnt/workspace/de-runtime/target/debug/de-runtime}
DENO=${DENO:-/home/msk/.deno/bin/deno}
NCONN=${NCONN:-10}
NLINES=${NLINES:-20000}
REPS=${REPS:-2}

bench_once() {
  local label="$1"; shift
  rm -f server.log
  ( timeout 90s "$@" ) > server.log 2>&1 &
  local spid=$!
  for _ in $(seq 1 150); do grep -q READY server.log 2>/dev/null && break; sleep 0.1; done
  local port
  port=$(head -1 server.log | awk '{print $2}')
  if [ -z "$port" ]; then
    echo "$label: NO SERVER"; cat server.log
    kill $spid 2>/dev/null; wait $spid 2>/dev/null; return
  fi
  echo -n "$label: "
  python3 -I client.py "$port" "$NCONN" "$NLINES"
  kill $spid 2>/dev/null; wait $spid 2>/dev/null
}

for rep in $(seq 1 "$REPS"); do
  bench_once "fork-debug stream rep$rep" env DE_RUNTIME_DIR="$PWD/.de-runtime-stream" "$BIN" run --no-prompt --allow-read="$PWD" --allow-net=127.0.0.1 stream_echo.ts
  bench_once "fork-debug raw    rep$rep" env DE_RUNTIME_DIR="$PWD/.de-runtime-raw" "$BIN" run --no-prompt --allow-read="$PWD" --allow-net=127.0.0.1 raw_echo.ts
  bench_once "release-deno stream rep$rep" env DE_RUNTIME_DIR="$PWD/.de-deno-stream" "$DENO" run --no-prompt --allow-read="$PWD" --allow-net=127.0.0.1 stream_echo.ts
  bench_once "release-deno raw    rep$rep" env DE_RUNTIME_DIR="$PWD/.de-deno-raw" "$DENO" run --no-prompt --allow-read="$PWD" --allow-net=127.0.0.1 raw_echo.ts
  bench_once "node readline       rep$rep" node node_echo.js
done
true
