#!/usr/bin/env bash
# Runs the PTY tests ported from upstream's tests/integration against the de-runtime binary.
#
#   tests/pty_runner/run.sh [--filter=x] [--jobs=n] [--update-expectations]
#
# Builds nothing: run `cargo build -p de-runtime` first. DE_RUNTIME selects another binary.
set -eu
cd "$(dirname "$0")/../.."
exec python3 tests/pty_runner/main.py "$@"
