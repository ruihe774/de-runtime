#!/usr/bin/env bash
# Rust source-based code coverage of de-runtime, measured while the test suites run.
#
#   tests/coverage/run.sh [--only=a,b | --skip=a,b] [--no-build] [--html]
#
# Suites: rust (cargo test), smoke, harness (upstream unit tests), specs, wpt.
# All of them by default; wpt needs `uv` and the web-platform.test host names (see
# tests/wpt/README.md), so it is the one you will most often --skip locally.
#
# Needs `cargo install cargo-llvm-cov` and `rustup component add llvm-tools`.
# The instrumented build goes to target/llvm-cov-target (your normal target/debug is
# untouched, except for test_server, which the harness and specs expect there).
#
# Output (target/coverage/):
#   <suite>.lcov   coverage of that suite alone (upload each with its own Codecov flag)
#   lcov.info      all suites combined
#   summary.txt    per-file table of the combined result (and html/ with --html)
#
# A failing suite does not stop the run (its data would be missing from the report);
# the script lists the failing suites at the end and exits 1.
set -u
cd "$(dirname "$0")/../.."
ROOT=$PWD
ALL=(rust smoke harness specs wpt)
suites=("${ALL[@]}"); build=1; html=0
for arg in "$@"; do
  case "$arg" in
    --only=*) IFS=, read -ra suites <<<"${arg#--only=}" ;;
    --skip=*)
      IFS=, read -ra skip <<<"${arg#--skip=}"; suites=()
      for s in "${ALL[@]}"; do [[ " ${skip[*]} " == *" $s "* ]] || suites+=("$s"); done ;;
    --no-build) build=0 ;;
    --html) html=1 ;;
    -h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d;s/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done
for s in "${suites[@]}"; do
  [[ " ${ALL[*]} " == *" $s "* ]] || { echo "unknown suite: $s (${ALL[*]})" >&2; exit 2; }
done
command -v cargo-llvm-cov >/dev/null || { echo "cargo-llvm-cov is missing: cargo install cargo-llvm-cov" >&2; exit 2; }

OUT=$ROOT/target/coverage
STASH=$OUT/profraw
export CARGO_TARGET_DIR=$ROOT/target/llvm-cov-target
rm -rf "$OUT"; mkdir -p "$STASH"

if [ "$build" = 1 ] && [[ " ${suites[*]} " =~ " harness " || " ${suites[*]} " =~ " specs " ]]; then
  # The servers are test helpers, not under measurement: build them normally.
  (unset CARGO_TARGET_DIR; cargo build -p test_server) || exit 1
fi

# Instrument everything built from here on, and make every process (the binary, and
# whatever it spawns) write .profraw files into the target dir.
eval "$(cargo llvm-cov show-env --sh 2>/dev/null)"
profraw_dir=$CARGO_TARGET_DIR
# Build scripts run instrumented too; keep their profiles out of the source tree.
export LLVM_PROFILE_FILE=$profraw_dir/build-%p-%m.profraw

if [ "$build" = 1 ]; then
  cargo build -p de-runtime || exit 1
fi
BIN=$CARGO_TARGET_DIR/debug/de-runtime
[ -x "$BIN" ] || { echo "missing $BIN (drop --no-build?)" >&2; exit 1; }
export DE_RUNTIME=$BIN

report() { # report <lcov file>
  cargo llvm-cov report --lcov --output-path "$1" \
    --ignore-filename-regex '(^|/)(tests|\.cargo|rustc)/|/build\.rs$' >/dev/null
}

failed=()
for suite in "${suites[@]}"; do
  echo; echo "=== coverage suite: $suite"
  cargo llvm-cov clean --profraw-only 2>/dev/null
  export LLVM_PROFILE_FILE=$profraw_dir/$suite-%p-%m.profraw
  case "$suite" in
    rust)
      cargo test --workspace --no-fail-fast --exclude deno_core
      rc=$?
      # deno_core's tests crash V8 when run concurrently.
      cargo test -p deno_core --no-fail-fast -- --test-threads=1 || rc=1 ;;
    smoke)   tests/smoke/run.sh "$BIN"; rc=$? ;;
    harness) tests/harness/run.sh --quiet; rc=$? ;;
    specs)   tests/specs_runner/run.sh; rc=$? ;;
    wpt)     tests/wpt/run.sh setup && tests/wpt/run.sh run --all --quiet; rc=$? ;;
  esac
  export LLVM_PROFILE_FILE=$profraw_dir/build-%p-%m.profraw
  if [ "$rc" != 0 ]; then failed+=("$suite"); echo "!!! suite $suite failed (exit $rc)"; fi
  if compgen -G "$profraw_dir/$suite-*.profraw" >/dev/null; then
    report "$OUT/$suite.lcov"
    mkdir -p "$STASH/$suite"; mv "$profraw_dir"/$suite-*.profraw "$STASH/$suite/"
  else
    echo "!!! suite $suite produced no coverage data"; failed+=("$suite(no data)")
  fi
done

echo; echo "=== combining"
cargo llvm-cov clean --profraw-only 2>/dev/null
for suite in "${suites[@]}"; do
  [ -d "$STASH/$suite" ] && cp "$STASH/$suite"/*.profraw "$profraw_dir/"
done
report "$OUT/lcov.info"
cargo llvm-cov report > "$OUT/summary.txt" \
  --ignore-filename-regex '(^|/)(tests|\.cargo|rustc)/|/build\.rs$'
[ "$html" = 1 ] && cargo llvm-cov report --html --output-dir "$OUT/html" \
  --ignore-filename-regex '(^|/)(tests|\.cargo|rustc)/|/build\.rs$' >/dev/null
tail -n 1 "$OUT/summary.txt"
echo "reports: ${OUT#$ROOT/}/{lcov.info,summary.txt$([ "$html" = 1 ] && echo ,html/)} and per suite: $(cd "$OUT" && ls *.lcov | grep -v '^lcov.info$' | tr '\n' ' ')"
if [ ${#failed[@]} -gt 0 ]; then echo "FAILED suites: ${failed[*]}"; exit 1; fi
