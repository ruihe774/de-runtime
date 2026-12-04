#!/bin/bash
# Issue 37114: doubled-comma escaping in --allow-read.
# Adapted from the issue body: stdin entry via `-` instead of a here-string;
# same flag value and script, same expected behavior.
set +e
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
CASE=/tmp/de-runtime-repro-20261203-c09b8580/cases/37114

run_case() {
  name=$1; shift
  dir="$CASE/deno-$name"
  rm -rf "$dir"; mkdir -p "$dir"
  echo "=== $name ==="
  printf 'console.log("script started")\n' | \
    DE_RUNTIME_DIR="$dir" timeout 15s "$BIN" "$@"
  echo "EXIT:$?"
}

run_case doubled_comma_read run --no-config --no-prompt '--allow-read=/tmp/deno,,comma' -
run_case singled_comma_read run --no-config --no-prompt '--allow-read=/tmp/deno,comma' -
run_case plain_path_read   run --no-config --no-prompt '--allow-read=/tmp/deno' -
run_case doubled_comma_write run --no-config --no-prompt '--allow-write=/tmp/deno,,comma' -
