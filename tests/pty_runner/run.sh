#!/usr/bin/env bash
# Runs the PTY tests ported from upstream's tests/integration against the de-runtime binary.
#
#   tests/pty_runner/run.sh [--filter=x] [--jobs=n] [--update-expectations]
#   tests/pty_runner/run.sh --selftest   # the runner's own tests (selftest.py)
#
# Builds nothing: run `cargo build -p de-runtime` first. DE_RUNTIME selects another binary.
set -eu
cd "$(dirname "$0")/../.."
if [ "${1:-}" = "--selftest" ]; then
  exec python3 tests/pty_runner/selftest.py
fi
exec python3 tests/pty_runner/main.py "$@"
