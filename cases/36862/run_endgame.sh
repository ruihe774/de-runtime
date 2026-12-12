#!/bin/sh
# Usage: ./run_endgame.sh <M-MiB> <label> <pause-ms> <slow-window-bytes>
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd); OUT=$(CDPATH= cd -- "$DIR/../../artifacts/36862" && pwd)
SIZE=$1; LABEL=$2; PAUSE=${3:-4000}; SLOWWIN=${4:-98304}
PORT=18456; BACKEND=18457; CERT="$DIR/cert.pem"; KEY="$DIR/key.pem"
PLAIN=$(python3 -I -c "print(round(float('$SIZE')*1048576))")
TOTAL=$(python3 -I -c "import math;b=$PLAIN+14;print(b+5*math.ceil(b/16384)+800)")
DE_RUNTIME_DIR="$DIR/cache-server" "$BIN" run --no-prompt --allow-net="127.0.0.1:$BACKEND" --allow-read="$CERT,$KEY" "$DIR/server2.ts" "$BACKEND" "$CERT" "$KEY" >"$OUT/server6-$LABEL.log" 2>&1 &
SPID=$!; sleep 0.3
python3 -I "$DIR/proxy6.py" "$PORT" "$BACKEND" "$PAUSE" 50000 65536 "$TOTAL" "$SLOWWIN" 4096 >"$OUT/proxy6-$LABEL.log" 2>&1 &
PPID2=$!; sleep 0.3
DE_RUNTIME_DIR="$DIR/cache-client" timeout 25s "$BIN" run --no-prompt --allow-net="localhost:$PORT" --allow-read="$CERT" --cert="$CERT" "$DIR/client2.ts" "wss://localhost:$PORT" "$SIZE" >"$OUT/client6-$LABEL.log" 2>&1
echo "client_exit=$?"
kill "$PPID2" "$SPID" 2>/dev/null; wait "$PPID2" 2>/dev/null; wait "$SPID" 2>/dev/null
echo "--- client ---"; grep -E "sending|ZERO|bufferedAmount=0|error" "$OUT/client6-$LABEL.log"
echo "--- server ---"; cat "$OUT/server6-$LABEL.log"
echo "--- proxy ---"; cat "$OUT/proxy6-$LABEL.log"
