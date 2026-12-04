#!/bin/bash
# Case 37153: IPv6 CIDR in --allow-net/--deny-net
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"
round() { # desc -- args...
  desc="$1"; shift
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### $desc"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN $*"
  DE_RUNTIME_DIR="$d" timeout 15s "$BIN" "$@" 2>&1
  echo "exit=$?"
  echo
}
echo "\$ $BIN --version"
"$BIN" --version
echo
round "control: --allow-net --deny-net=127.0.0.0/8 (IPv4 CIDR parses; denial at request)" run --no-prompt --allow-net --deny-net=127.0.0.0/8 main.ts http://127.0.0.1:8000/
round "control: --allow-net --deny-net=[::1] (IPv6 literal parses; denial at request)" run --no-prompt --allow-net --deny-net=[::1] main.ts http://[::1]:8000/
round "issue: --deny-net=::1/128" run --no-prompt --allow-net --deny-net=::1/128 main.ts http://[::1]:8000/
round "issue: --deny-net=[::1]/128" run --no-prompt --allow-net --deny-net=[::1]/128 main.ts http://[::1]:8000/
round "issue: --deny-net=fc00::/7" run --no-prompt --allow-net --deny-net=fc00::/7 main.ts http://[fc00::1]:8000/
round "issue: --deny-net=[fc00::]/7" run --no-prompt --allow-net --deny-net=[fc00::]/7 main.ts http://[fc00::1]:8000/
round "issue: --allow-net=::1/128 alone" run --no-prompt --allow-net=::1/128 main.ts http://[::1]:8000/
round "issue: --allow-net=[::1]/128 alone" run --no-prompt --allow-net=[::1]/128 main.ts http://[::1]:8000/

# Loopback control: IPv4 CIDR allow actually grants, deny actually denies.
PORT=18321
start_server() { python3 -I server.py "$PORT" & SRV=$!; sleep 0.4; }
stop_server() { kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; }
start_server
d=$(mktemp -d ./de-runtime-dir.XXXXXX)
echo "### control: --allow-net=127.0.0.0/8 actually allows local fetch"
echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN run --no-prompt --allow-net=127.0.0.0/8 main.ts http://127.0.0.1:$PORT/"
DE_RUNTIME_DIR="$d" timeout 15s "$BIN" run --no-prompt --allow-net=127.0.0.0/8 main.ts "http://127.0.0.1:$PORT/" 2>&1
echo "exit=$?"; echo
stop_server
echo "### control: --allow-net --deny-net=127.0.0.0/8 denies local fetch (no server needed; denial precedes connect)"
d=$(mktemp -d ./de-runtime-dir.XXXXXX)
echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN run --no-prompt --allow-net --deny-net=127.0.0.0/8 main.ts http://127.0.0.1:$PORT/"
DE_RUNTIME_DIR="$d" timeout 15s "$BIN" run --no-prompt --allow-net --deny-net=127.0.0.0/8 main.ts "http://127.0.0.1:$PORT/" 2>&1
echo "exit=$?"
