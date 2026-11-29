#!/usr/bin/env bash
# Turn the .profraw files a suite wrote while running an instrumented binary into lcov.
#
#   tests/coverage/report.sh <suite> [binary]
#
# CI builds the debug binary with `-C instrument-coverage` on workspace crates, via
# tests/coverage/rustc-wrapper.sh (see build-debug) and every
# test job runs it with LLVM_PROFILE_FILE=$PWD/target/profraw/%p-%m.profraw. Afterwards
# this merges those files and writes target/coverage/<suite>.lcov for Codecov.
# Needs `rustup component add llvm-tools` (no cargo-llvm-cov).
set -eu
cd "$(dirname "$0")/../.."
suite=${1:?usage: report.sh <suite> [binary]}
bin=${2:-target/debug/de-runtime}
bindir=$(rustc --print sysroot)/lib/rustlib/$(rustc -vV | sed -n 's/^host: //p')/bin
[ -x "$bindir/llvm-profdata" ] || { echo "llvm-tools is missing: rustup component add llvm-tools" >&2; exit 2; }
shopt -s nullglob
files=(target/profraw/*.profraw)
[ ${#files[@]} -gt 0 ] || { echo "no .profraw files in target/profraw (was LLVM_PROFILE_FILE set?)" >&2; exit 1; }
mkdir -p target/coverage
"$bindir/llvm-profdata" merge -sparse -o target/coverage/"$suite".profdata "${files[@]}"
"$bindir/llvm-cov" export --format=lcov --instr-profile=target/coverage/"$suite".profdata \
  --ignore-filename-regex='(^|/)(tests|\.cargo|rustc)/|/build\.rs$' "$bin" \
  > target/coverage/"$suite".lcov
echo "wrote target/coverage/$suite.lcov ($(grep -c '^SF:' target/coverage/"$suite".lcov) files)"
