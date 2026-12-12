#!/bin/sh
# Generates a 540 MB JSON string (just over V8's maximum string length). Not committed.
set -e
{ printf '"'; head -c 540000000 /dev/zero | tr '\0' a; printf '"'; } > big.json
