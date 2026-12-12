#!/bin/bash
# Case 29312: panic in deno_core callsite_fns via Error.prepareStackTrace + Array.prototype["0"]
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
echo "\$ $BIN --version"; "$BIN" --version; echo
run() { # desc timeout file [extra args...]
  desc="$1"; tmo="$2"; file="$3"; shift 3
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### $desc"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout ${tmo}s $BIN run --no-prompt --allow-net $* $file"
  DE_RUNTIME_DIR="$d" timeout "${tmo}s" "$BIN" run --no-prompt --allow-net "$@" "$file" 2>&1
  echo "exit=$?"; echo
}
ulimit -c 0
run "original_adapted.js: issue script + loopback port + orderly server.shutdown (repro)" 15 original_adapted.js
run "original_as_written.js: issue script verbatim-style, server left running (no panic within timeout)" 10 original_as_written.js
run "control_no_array_getter.js: same flow without Array.prototype['0'] accessor" 15 control_no_array_getter.js
run "control_getter_no_stack_access.js: accessor present, no prepareStackTrace/stack formatting" 15 control_getter_no_stack_access.js
run "minimal_direct.js: attempt to simplify to plain new Error().stack (does not panic)" 15 minimal_direct.js
