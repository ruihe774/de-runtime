#!/usr/bin/env bash
# Web Platform Tests for de-runtime.
#
#   tests/wpt/run.sh setup                  # check the environment, build the manifest
#   tests/wpt/run.sh run [-- filters...]    # run tests and check them against the expectations
#   tests/wpt/run.sh update [-- filters...] # rewrite the expectations to match reality
#
# See tests/wpt/README.md. Needs `uv` (for the Python 3.11 the WPT server wants)
# and `cargo build -p de-runtime`; DE_RUNTIME selects another binary.
set -eu
cd "$(dirname "$0")/../.."
BIN="${DE_RUNTIME:-target/debug/de-runtime}"
VENV=target/wpt-venv

if [ ! -x "$VENV/bin/python" ]; then
  uv venv --python 3.11 "$VENV"
  uv pip install --python "$VENV/bin/python" pyyaml==6.0.1 zstandard
fi

wpt() { (cd tests/wpt/suite && "../../../$VENV/bin/python" wpt --venv "../../../$VENV" --skip-venv-setup "$@"); }

cmd=("$BIN" run -A --unsafely-ignore-certificate-errors --import-map=import_map.json tests/wpt/wpt.ts "$@")

if getent hosts web-platform.test >/dev/null 2>&1; then
  exec "${cmd[@]}"
fi

# web-platform.test and its subdomains must resolve to 127.0.0.1. Without
# root, bind a copy of /etc/hosts that has them over /etc/hosts in a private
# user + mount namespace (only the processes started here see it).
hosts="$(mktemp)"
trap 'rm -f "$hosts"' EXIT
{ cat /etc/hosts; wpt make-hosts-file; } > "$hosts"
if ! unshare -rm true 2>/dev/null; then
  echo "web-platform.test does not resolve and user namespaces are unavailable." >&2
  echo "Add the entries to /etc/hosts: (cd tests/wpt/suite && ../../../$VENV/bin/python wpt --venv ../../../$VENV --skip-venv-setup make-hosts-file) | sudo tee -a /etc/hosts" >&2
  exit 1
fi
unshare -rm bash -c 'mount --bind "$1" /etc/hosts && shift && exec "$@"' _ "$hosts" "${cmd[@]}"
