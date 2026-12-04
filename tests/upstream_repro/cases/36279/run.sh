#!/bin/sh
# Run the 36279 repro with localhost resolving to both ::1 and 127.0.0.1.
# A private user+mount namespace bind-mounts hosts over /etc/hosts; the host
# system files are not modified.
set -eu
cd "$(dirname "$0")"
rm -rf .cache
exec unshare -Urm sh -c '
  mount --bind "$PWD/hosts" /etc/hosts || exit 90
  ulimit -c 0
  exec timeout 20s env DE_RUNTIME_DIR="$PWD/.cache" \
    /mnt/workspace/de-runtime/target/debug/de-runtime run --no-prompt \
    --allow-net=localhost,127.0.0.1,[::1] happy_eyeballs.js
'
