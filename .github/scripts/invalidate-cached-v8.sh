#!/usr/bin/env bash
# Swatinem/rust-cache saves only build/, .fingerprint/ and deps/ from a profile
# directory, and inside build/ only the entries named after a package. The
# prebuilt V8 static library that v8's build script downloads into a gn_out/
# directory next to build/ (old layout) or inside build/ (new layout) is not a
# package, so it never survives in the cache. The build-script output does
# survive, so cargo does not re-run the script and does not re-download the
# archive. That is normally harmless because the v8 rlib embeds the library;
# but when a dependency change forces the rlib itself to be rebuilt, rustc
# cannot find the archive and fails with
# "could not find native static library `rusty_v8`".
#
# Cargo's build-dir layouts differ (v8's build script puts gn_out three levels
# above OUT_DIR, so it moves too):
#   old: <profile>/build/v8-<hash>/output, gn_out in <profile>/gn_out,
#        fingerprint in <profile>/.fingerprint/v8-<hash>
#   new: <profile>/build/v8/<hash>/run/stdout (the build script's run unit; the
#        sibling <hash> directory without run/ is the build script's compile
#        unit), gn_out in <profile>/build/gn_out, fingerprint in
#        <profile>/build/v8/<hash>/fingerprint
#
# Drop the cached v8 build whenever the archive is missing, which makes the build
# script fetch it again. Usage: invalidate-cached-v8.sh <target-dir>...
set -euo pipefail

outputs=$(mktemp)
trap 'rm -f "$outputs"' EXIT

# Finish every traversal before removing anything underneath the searched paths.
for dir in "$@"; do
  [ -d "$dir" ] || continue
  find "$dir" -type f \( -path '*/build/v8-*/output' -o -path '*/build/v8/*/run/stdout' \) \
    -print0 2>/dev/null >> "$outputs"
done

while IFS= read -r -d '' output; do
  # Another output from the same profile may already have invalidated it.
  [ -f "$output" ] || continue
  unit=$(dirname "$output")
  # The new layout's output file sits one level deeper, in run/.
  [ "$(basename "$unit")" = run ] && unit=$(dirname "$unit")
  if [ "$(basename "$(dirname "$unit")")" = v8 ]; then
    # <profile>/build/v8/<hash>/run/stdout
    layout=new
    build=$(dirname "$(dirname "$unit")")
    gn_out="$build/gn_out"
    profile=$(dirname "$build")
  else
    # <profile>/build/v8-<hash>/output
    layout=old
    build=$(dirname "$unit")
    profile=$(dirname "$build")
    gn_out="$profile/gn_out"
  fi
  if ! compgen -G "$gn_out/obj/librusty_v8.a" >/dev/null &&
    ! compgen -G "$gn_out/obj/rusty_v8.lib" >/dev/null; then
    echo "V8 archive is missing from $gn_out; invalidating the cached v8 build ($layout layout)"
    if [ "$layout" = new ]; then
      rm -rf "$build/v8"
    else
      rm -rf "$build"/v8-* "$profile"/.fingerprint/v8-*
    fi
  fi
done < "$outputs"
