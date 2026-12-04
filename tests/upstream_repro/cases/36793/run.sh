#!/bin/bash
# Case 36793: hot loop slows down when its callback argument changes.
set -u
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
cd "$(dirname "$0")"
echo "\$ $BIN --version"; "$BIN" --version; echo
one() { # n seq label
  n="$1"; seq="$2"; label="$3"
  d=$(mktemp -d ./de-runtime-dir.XXXXXX)
  echo "### $label (N=$n, sequence: $seq)"
  echo "\$ DE_RUNTIME_DIR=<fresh> timeout 60s $BIN run --no-prompt perf_issue_callbacks.js \"$seq\" $n"
  DE_RUNTIME_DIR="$d" timeout 60s "$BIN" run --no-prompt perf_issue_callbacks.js "$seq" "$n" 2>&1
  echo "exit=$?"; echo
}
one 20000000 "box box box box" "baseline box only"
one 20000000 "lanczos3 lanczos3 lanczos3 lanczos3" "baseline lanczos3 only"
one 20000000 "box box lanczos3 lanczos3" "issue demo-1 direction: box then lanczos3"
one 20000000 "lanczos3 lanczos3 box box" "issue demo-2 direction: lanczos3 then box"
one 20000000 "lanczos3 lanczos3 box box box box" "persistence of slowdown after switch"
one 100000000 "lanczos3 lanczos3 box box" "scaled-up confirm (N=1e8, lanczos3 then box)"
true
