#!/usr/bin/env bash
# Runs the applicable part of upstream's tests/specs against the de-runtime binary.
#
#   tests/specs_runner/run.sh [main.js options]      (see the header of main.js)
#
# Builds nothing: run `cargo build -p de-runtime -p test_server` first.
# DE_RUNTIME selects another binary. Examples:
#   tests/specs_runner/run.sh --filter=run/permission
#   tests/specs_runner/run.sh --skips
#   tests/specs_runner/run.sh --selftest        # the wildcard matcher's own tests
set -eu
cd "$(dirname "$0")/../.."
BIN="${DE_RUNTIME:-target/debug/de-runtime}"
if [ "${1:-}" = "--selftest" ]; then
  exec "$BIN" run -A tests/specs_runner/wildcard_test.js
fi
exec "$BIN" run -A tests/specs_runner/main.js --bin="$BIN" "$@"
