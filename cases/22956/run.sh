#!/bin/bash
# Issue 22956: prompt() vs confirm() on Ctrl+D (EOF) over a real pty.
set +e
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
CASE=/tmp/de-runtime-repro-20261203-c09b8580/cases/22956
for code in 'prompt()' 'confirm()'; do
  name=$(echo "$code" | tr -d '()')
  dir="$CASE/deno-$name"
  rm -rf "$dir"; mkdir -p "$dir"
  echo "=== $code ==="
  DE_RUNTIME_DIR="$dir" timeout 15s python3 -I "$CASE/pty_ctrl_d.py" "$BIN" "$code"
  echo "EXIT:$?"
done
