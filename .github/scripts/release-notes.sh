#!/usr/bin/env bash
# Print the CHANGES.md section of a release: the lines under the heading
# `## <version>` (optionally followed by ` - <date>`), up to the next `## `.
# The version is the tag, with or without the leading `v`.
# Usage: release-notes.sh <tag> [changes-file]
# Fails when the section is missing or empty.
set -euo pipefail

tag=${1:?usage: release-notes.sh <tag> [changes-file]}
file=${2:-CHANGES.md}
version=${tag#v}

notes=$(awk -v version="$version" '
  /^## / {
    if (found) exit
    title = substr($0, 4)
    sub(/[ \t]+-[ \t].*$/, "", title)   # drop " - <date>"
    sub(/^v/, "", title)
    sub(/[ \t]+$/, "", title)
    if (title == version) found = 1
    next
  }
  found { print }
' "$file")

# Trim blank lines at both ends.
notes=$(printf '%s\n' "$notes" | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}')

if [ -z "$notes" ]; then
  echo "error: no entry for $tag in $file (expected a '## $version' heading with content)" >&2
  exit 1
fi
printf '%s\n' "$notes"
