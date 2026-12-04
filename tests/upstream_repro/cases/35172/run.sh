#!/bin/bash
# Case 35172: new URL("///test", base) throws instead of resolving.
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
echo "\$ $BIN --version"; "$BIN" --version; echo
run() { # file label
  f="$1"; label="$2"
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### $label ($f)"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout 15s $BIN run --no-prompt $f"
  DE_RUNTIME_DIR="$d" timeout 15s "$BIN" run --no-prompt "$f" 2>&1
  echo "exit=$?"; echo
}
run repro.js "issue cases (special-scheme base)"
run control.js "control cases"
true
