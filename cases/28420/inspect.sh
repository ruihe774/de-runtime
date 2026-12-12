#!/usr/bin/env bash
# Static inspection for issue 28420: deno_runtime enables deno_http's default
# features, which include default_property_extractor; Cargo unifies that with
# an embedder's `default-features = false`, so the custom-extractor variant of
# the deno_http extension cannot be selected.
set -u
ROOT=/mnt/workspace/de-runtime
echo "== runtime/Cargo.toml: deno_http dependency =="
grep -n "deno_http" "$ROOT/runtime/Cargo.toml"
echo "== workspace dependency =="
grep -n "deno_http = " "$ROOT/Cargo.toml"
echo "== ext/http/Cargo.toml: features =="
sed -n '/^\[features\]/,/^\[lib\]/p' "$ROOT/ext/http/Cargo.toml"
echo "== ext/http/lib.rs: cfg gates and exported extractor API =="
grep -n 'cfg(not(feature = "default_property_extractor"))\|cfg(feature = "default_property_extractor")\|parameters = \[ HTTP: HttpPropertyExtractor \]\|pub use request_properties::' "$ROOT/ext/http/lib.rs"
