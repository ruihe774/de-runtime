#!/usr/bin/env bash
# Swatinem/rust-cache saves only build/, .fingerprint/ and deps/ from a profile
# directory (it deletes everything else), so the prebuilt V8 static library that
# v8's build script downloads into <profile>/gn_out/ never survives in the cache.
# The build-script output does survive, so cargo does not re-run the script and
# does not re-download the archive. That is normally harmless because the v8 rlib
# embeds the library; but when a dependency change forces the rlib itself to be
# rebuilt, rustc cannot find the archive and fails with
# "could not find native static library `rusty_v8`".
#
# Drop the cached v8 build whenever the archive is missing, which makes the build
# script fetch it again. Usage: invalidate-cached-v8.sh <target-dir>...
set -euo pipefail

outputs=$(mktemp)
trap 'rm -f "$outputs"' EXIT

# Finish every traversal before removing anything underneath the searched paths.
for dir in "$@"; do
  [ -d "$dir" ] || continue
  find "$dir" -type f -path '*/build/v8-*/output' -print0 2>/dev/null >> "$outputs"
done

while IFS= read -r -d '' output; do
  # Another output from the same profile may already have invalidated it.
  [ -f "$output" ] || continue
  # <profile>/build/v8-<hash>/output
  profile=$(dirname "$(dirname "$(dirname "$output")")")
  if ! compgen -G "$profile/gn_out/obj/librusty_v8.a" >/dev/null &&
    ! compgen -G "$profile/gn_out/obj/rusty_v8.lib" >/dev/null; then
    echo "V8 archive is missing from $profile/gn_out; invalidating the cached v8 build"
    rm -rf "$profile"/build/v8-* "$profile"/.fingerprint/v8-*
  fi
done < "$outputs"
