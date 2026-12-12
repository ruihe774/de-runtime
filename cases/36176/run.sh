#!/bin/bash
# Runner for denoland/deno#36176. Copies the supplied binary to a fresh temp
# path, launches it, atomically renames a second copy over that path while the
# process is alive, and lets the in-process repro observe Deno.execPath().
set -u
B=/tmp/de-runtime-repro-20261203-c09b8580
CASE=$B/cases/36176
SRC=/mnt/workspace/de-runtime/target/debug/de-runtime
ART=$B/artifacts/36176
WORK=$CASE/work

rm -rf "$WORK"
mkdir -p "$WORK/bin"
cp "$SRC" "$WORK/bin/de-runtime"
cp "$SRC" "$WORK/new-de-runtime"
chmod +x "$WORK/bin/de-runtime" "$WORK/new-de-runtime"
echo "copied binary size: $(stat -c %s "$WORK/bin/de-runtime")"

cd "$WORK" || exit 1
DE_RUNTIME_DIR="$WORK/.deno" timeout 20s "$WORK/bin/de-runtime" \
  run --no-prompt --allow-run "$CASE/execpath.ts" \
  > "$ART/stdout.txt" 2> "$ART/stderr.txt" &
PID=$!

sleep 1
mv -f "$WORK/new-de-runtime" "$WORK/bin/de-runtime"
echo "replaced $WORK/bin/de-runtime (atomic rename) while pid $PID was running"
ls -l "$WORK/bin/de-runtime"

wait $PID
CODE=$?
echo "runtime exit=$CODE"
exit $CODE
