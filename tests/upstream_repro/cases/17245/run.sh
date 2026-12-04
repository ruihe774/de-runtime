#!/bin/sh
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
echo "+ DE_RUNTIME_DIR=$PWD/cache timeout 20s $BIN run --no-prompt opaque_path_roundtrip.js"
DE_RUNTIME_DIR="$PWD/cache" timeout 20s "$BIN" run --no-prompt opaque_path_roundtrip.js
echo "exit=$?"
