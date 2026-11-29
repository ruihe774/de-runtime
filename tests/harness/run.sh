#!/usr/bin/env bash
# Runs the upstream unit tests against the de-runtime binary.
#
#   tests/harness/run.sh [main.ts options] [files or dirs]   (default: tests/unit)
#   tests/harness/run.sh --selftest   # the harness's own tests (fixtures/, no server)
#
# Builds nothing: run `cargo build -p de-runtime -p test_server` first.
# DE_RUNTIME selects another binary. Examples:
#   tests/harness/run.sh tests/unit/fetch_test.ts
#   tests/harness/run.sh --quiet --filter=Headers tests/unit
set -eu
cd "$(dirname "$0")/../.."
BIN="${DE_RUNTIME:-target/debug/de-runtime}"
if [ "${1:-}" = "--selftest" ]; then
  DE_RUNTIME="$BIN" exec "$BIN" run -A tests/harness/selftest.ts
fi
targets=(); opts=()
for arg in "$@"; do
  case "$arg" in -*) opts+=("$arg") ;; *) targets+=("$arg") ;; esac
done
[ ${#targets[@]} -gt 0 ] || targets=(tests/unit)
exec "$BIN" run -A tests/harness/main.ts --profile=unit --server \
  --bin="$BIN" ${opts[@]+"${opts[@]}"} "${targets[@]}"
