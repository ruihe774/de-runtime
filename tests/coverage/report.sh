#!/usr/bin/env bash
# Turn the .profraw files a suite wrote while running an instrumented binary into lcov.
#
#   tests/coverage/report.sh <suite> [binary]
#   tests/coverage/report.sh rust [deps-directory]
#
# CI builds the debug binary and Rust tests with `-C instrument-coverage` on workspace
# crates, via tests/coverage/rustc-wrapper.sh, and every test job runs them with
# LLVM_PROFILE_FILE=$PWD/target/profraw/%p-%m.profraw. Afterwards this merges those
# files and writes target/coverage/<suite>.lcov for Codecov. The rust subcommand
# collects the test executables from target/debug/deps (or build/*/*/out) instead of a single binary.
# Needs `rustup component add llvm-tools` (no cargo-llvm-cov).
set -eu
cd "$(dirname "$0")/../.."
suite=${1:?usage: report.sh <suite> [binary] | rust [deps-directory]}
bindir=$(rustc --print sysroot)/lib/rustlib/$(rustc -vV | sed -n 's/^host: //p')/bin
[ -x "$bindir/llvm-profdata" ] || { echo "llvm-tools is missing: rustup component add llvm-tools" >&2; exit 2; }
shopt -s nullglob
objects=()
if [ "$suite" = rust ]; then
  # Older Cargo puts the test executables in target/debug/deps, newer ones in
  # target/debug/build/<package>/<hash>/out (the new build-dir layout).
  if [ -n "${2:-}" ]; then candidates=("$2"/*); else candidates=(target/debug/deps/* target/debug/build/*/*/out/*); fi
  for bin in "${candidates[@]}"; do
    # Cargo's Linux test executables have no extension; skip libraries and metadata.
    [ -f "$bin" ] && [ -x "$bin" ] && [[ ${bin##*/} != *.* ]] || continue
    objects+=(-object "$bin")
  done
  [ ${#objects[@]} -gt 0 ] || { echo "no test executables in ${2:-target/debug/deps or target/debug/build/*/*/out}" >&2; exit 1; }
else
  objects=("${2:-target/debug/de-runtime}")
fi
files=(target/profraw/*.profraw)
[ ${#files[@]} -gt 0 ] || { echo "no .profraw files in target/profraw (was LLVM_PROFILE_FILE set?)" >&2; exit 1; }
mkdir -p target/coverage
"$bindir/llvm-profdata" merge -sparse -o target/coverage/"$suite".profdata "${files[@]}"
"$bindir/llvm-cov" export --format=lcov --instr-profile=target/coverage/"$suite".profdata \
  --ignore-filename-regex='(^|/)(tests|\.cargo|rustc)/|/build\.rs$' "${objects[@]}" \
  > target/coverage/"$suite".lcov
echo "wrote target/coverage/$suite.lcov ($(grep -c '^SF:' target/coverage/"$suite".lcov) files)"
