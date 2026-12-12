#!/bin/bash
# Adapted repro for issue 29503: jsr: import replaced by a loopback HTTP module.
set -u
cd "$(dirname "$0")"
BIN=${BIN:-/mnt/workspace/de-runtime/target/debug/de-runtime}
rm -f server.log
python3 -I server.py "$PWD/serve" > server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for _ in $(seq 1 100); do grep -q READY server.log 2>/dev/null && break; sleep 0.05; done
PORT=$(head -1 server.log | awk '{print $2}')
if [ -z "${PORT:-}" ]; then echo "NO SERVER"; cat server.log; exit 1; fi
echo "server: python3 -I server.py $PWD/serve  (127.0.0.1:$PORT)"
sed "s/__PORT__/$PORT/g" worker.template.ts > worker.ts
sed "s/__PORT__/$PORT/g" test.template.ts > test.ts
sed "s/import: false/import: [\"127.0.0.1:$PORT\"]/" test.ts > test_allow.ts

run_case() {
  local label="$1" dir="$2"; shift 2
  echo "--- $label ---"
  rm -rf "$PWD/$dir"
  echo "cmd: DE_RUNTIME_DIR=$PWD/$dir timeout 20s $BIN run --no-prompt --unstable-worker-options --allow-read=$PWD $* test.ts"
  DE_RUNTIME_DIR="$PWD/$dir" timeout 20s "$BIN" run --no-prompt --unstable-worker-options --allow-read="$PWD" "$@" test.ts; echo "EXIT: $?"
}

run_case "worker import:false, parent --allow-import=127.0.0.1:$PORT" .de-runtime-lit --allow-import=127.0.0.1:$PORT
echo "--- control A: worker import:[127.0.0.1:$PORT], parent allows ---"
rm -rf "$PWD/.de-runtime-allow"
echo "cmd: DE_RUNTIME_DIR=$PWD/.de-runtime-allow timeout 20s $BIN run --no-prompt --unstable-worker-options --allow-read=$PWD --allow-import=127.0.0.1:$PORT test_allow.ts"
DE_RUNTIME_DIR="$PWD/.de-runtime-allow" timeout 20s "$BIN" run --no-prompt --unstable-worker-options --allow-read="$PWD" --allow-import=127.0.0.1:$PORT test_allow.ts; echo "EXIT: $?"
run_case "control B: parent --allow-import=deny.invalid, worker import:false" .de-runtime-denyparent --allow-import=deny.invalid
