#!/bin/sh
# Usage: ./run_proxy.sh <message-MiB> <run-label>
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
OUT=$(CDPATH= cd -- "$DIR/../../artifacts/36862" && pwd)
MB=${1:-8}; LABEL=${2:-proxy}
PORT=18444; BACKEND=18445; RATE=${RATE:-0}; RCVBUF=${RCVBUF:-16384}
CERT="$DIR/cert.pem"; KEY="$DIR/key.pem"
echo "+ DE_RUNTIME_DIR=... $BIN run --no-prompt --allow-net=127.0.0.1:$BACKEND --allow-read=$CERT,$KEY server.ts $BACKEND $CERT $KEY (background)"
DE_RUNTIME_DIR="$DIR/cache-server" "$BIN" run --no-prompt --allow-net="127.0.0.1:$BACKEND" --allow-read="$CERT,$KEY" "$DIR/server.ts" "$BACKEND" "$CERT" "$KEY" >"$OUT/server-$LABEL.log" 2>&1 &
SPID=$!
sleep 0.3
echo "+ python3 -I proxy.py $PORT $BACKEND $RATE (background)"
python3 -I "$DIR/proxy.py" "$PORT" "$BACKEND" "$RATE" "$RCVBUF" >"$OUT/proxy-$LABEL.log" 2>&1 &
PPID2=$!
sleep 0.3
echo "+ DE_RUNTIME_DIR=... $BIN run --no-prompt --allow-net=localhost:$PORT --allow-read=$CERT --cert=$CERT client.ts wss://localhost:$PORT $MB"
DE_RUNTIME_DIR="$DIR/cache-client" timeout 35s "$BIN" run --no-prompt --allow-net="localhost:$PORT" --allow-read="$CERT" --cert="$CERT" "$DIR/client.ts" "wss://localhost:$PORT" "$MB" >"$OUT/client-$LABEL.log" 2>&1
CRC=$?
echo "client_exit=$CRC"
kill "$PPID2" "$SPID" 2>/dev/null
wait "$PPID2" 2>/dev/null; wait "$SPID" 2>/dev/null
echo "--- client ---"; cat "$OUT/client-$LABEL.log"
echo "--- server ---"; cat "$OUT/server-$LABEL.log"
echo "--- proxy ---"; cat "$OUT/proxy-$LABEL.log"
