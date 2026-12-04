#!/bin/sh
# Usage: ./run.sh <message-MiB> <run-label>
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
OUT=$(CDPATH= cd -- "$DIR/../../artifacts/36862" && pwd)
MB=${1:-4}
LABEL=${2:-run}
PORT=18443
CERT="$DIR/cert.pem"; KEY="$DIR/key.pem"
echo "+ $BIN run --no-prompt --allow-net=127.0.0.1:$PORT --allow-read=$CERT,$KEY server.ts $PORT $CERT $KEY"
DE_RUNTIME_DIR="$DIR/cache-server" "$BIN" run --no-prompt --allow-net="127.0.0.1:$PORT" --allow-read="$CERT,$KEY" "$DIR/server.ts" "$PORT" "$CERT" "$KEY" >"$OUT/server-$LABEL.log" 2>&1 &
SPID=$!
sleep 0.7
echo "+ $BIN run --no-prompt --allow-net=localhost:$PORT --allow-read=$CERT --cert=$CERT client.ts wss://localhost:$PORT $MB"
DE_RUNTIME_DIR="$DIR/cache-client" timeout 20s "$BIN" run --no-prompt --allow-net="localhost:$PORT" --allow-read="$CERT" --cert="$CERT" "$DIR/client.ts" "wss://localhost:$PORT" "$MB" >"$OUT/client-$LABEL.log" 2>&1
CRC=$?
echo "client_exit=$CRC"
kill "$SPID" 2>/dev/null
wait "$SPID" 2>/dev/null
echo "server_exit=$?"
echo "--- client ---"; cat "$OUT/client-$LABEL.log"
echo "--- server ---"; cat "$OUT/server-$LABEL.log"
