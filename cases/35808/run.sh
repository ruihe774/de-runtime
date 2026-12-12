#!/usr/bin/env bash
# Issue 35808 canonical run: ArrayBuffer-churn benchmark with the default V8
# external-memory growing factor (1.1) vs 4 and 8, plus --trace-gc GC counts.
set -u
BIN=${BIN:-/mnt/workspace/de-runtime/target/debug/de-runtime}
D=$(cd "$(dirname "$0")" && pwd)
export DE_RUNTIME_DIR="$D/.deno_dir"
rm -rf "$DE_RUNTIME_DIR"

bench_case() {
  local label=$1 flag=$2
  echo "-- $label (flag='${flag:-<default>}')"
  if [ -z "$flag" ]; then
    timeout 60s "$BIN" run --no-prompt "$D/bench.js" 50000
  else
    timeout 60s "$BIN" run --no-prompt --v8-flags="$flag" "$D/bench.js" 50000
  fi
  echo "exit=$?"
}

echo "== benchmark, 50000 x ArrayBuffer(64 KiB), median of 5 runs"
bench_case default ""
bench_case factor4 "--external-memory-max-growing-factor=4"
bench_case factor8 "--external-memory-max-growing-factor=8"

echo "== --trace-gc, 20000 x ArrayBuffer(64 KiB)"
for label in default factor4; do
  if [ "$label" = default ]; then
    timeout 60s "$BIN" run --no-prompt "--v8-flags=--trace-gc" "$D/bench.js" 20000 > "$D/trace_$label.log" 2>&1
    rc=$?
  else
    timeout 60s "$BIN" run --no-prompt "--v8-flags=--trace-gc,--external-memory-max-growing-factor=4" "$D/bench.js" 20000 > "$D/trace_$label.log" 2>&1
    rc=$?
  fi
  echo "-- $label exit=$rc Mark-Compact=$(grep -c 'Mark-Compact' "$D/trace_$label.log") Scavenge=$(grep -c 'Scavenge' "$D/trace_$label.log")"
  grep 'ns/op' "$D/trace_$label.log"
done
