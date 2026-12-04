#!/bin/sh
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
DENO=/home/msk/.deno/bin/deno
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
OUT=$(CDPATH= cd -- "$DIR/../../artifacts/25349" && pwd)
PORT=9339
mkdir -p "$DIR/cache"
echo "+ $BIN run --no-prompt --inspect-brk=127.0.0.1:$PORT prof.ts  (background)"
DE_RUNTIME_DIR="$DIR/cache" "$BIN" run --no-prompt --inspect-brk=127.0.0.1:$PORT "$DIR/prof.ts" >"$OUT/runtime.stdout" 2>"$OUT/runtime.stderr" &
PID=$!
# wait for the inspector HTTP endpoint
i=0
while [ $i -lt 100 ]; do
  if curl -fsS "http://127.0.0.1:$PORT/json/list" >/dev/null 2>&1; then break; fi
  i=$((i+1)); sleep 0.1
done
echo "+ $DENO run -A cdp_client.ts $PORT $DIR/prof.ts $OUT"
cd "$DIR" && timeout 30s "$DENO" run -A --no-config cdp_client.ts "$PORT" "$DIR/prof.ts" "$OUT"
RC=$?
echo "client_exit=$RC"
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
echo "runtime_exit=$?"
