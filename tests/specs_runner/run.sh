#!/usr/bin/env bash
# Runs the applicable part of upstream's tests/specs against the de-runtime binary.
#
#   tests/specs_runner/run.sh [main.js options]      (see the header of main.js)
#
# Builds nothing: run `cargo build -p de-runtime -p test_server` first.
# DE_RUNTIME selects another binary. Examples:
#   tests/specs_runner/run.sh --filter=run/permission
#   tests/specs_runner/run.sh --skips
#   tests/specs_runner/run.sh --selftest        # the wildcard matcher's and the runner's own
#                                               # tests (selftest.js, fixtures/; no server)
set -eu
cd "$(dirname "$0")/../.."
BIN="${DE_RUNTIME:-target/debug/de-runtime}"
if [ "${1:-}" = "--selftest" ]; then
  "$BIN" run -A tests/specs_runner/wildcard_test.js
  DE_RUNTIME="$BIN" exec "$BIN" run -A tests/specs_runner/selftest.js
fi
exec "$BIN" run -A tests/specs_runner/main.js --bin="$BIN" "$@"
