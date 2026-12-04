#!/bin/sh
# Commands executed for this case. Usage: ./run.sh
BIN=/mnt/workspace/de-runtime/target/debug/de-runtime
ulimit -c 0
cd "$(dirname "$0")"
for f in decorated_namespace.ts control_no_decorator.ts decorator_inside_namespace.ts; do
  echo "=== $f ==="
  echo "+ DE_RUNTIME_DIR=$PWD/cache-$f timeout 20s $BIN run --no-prompt $f"
  DE_RUNTIME_DIR="$PWD/cache-$f" timeout 20s "$BIN" run --no-prompt "$f"
  echo "exit=$?"
done
