# Wording of module resolution/loading errors and small loader behaviours.
# Sourced by run.sh (uses its `check`).
check "wording: missing module"  1 'error: Module not found "file:///' -- run wording/missing.ts
check "wording: missing module position" 1 'wording/missing.ts:1:8' -- run wording/missing.ts
check "wording: missing entry"   1 'error: Module not found "file:///' -- run wording/nope.ts
check "wording: directory entry" 1 "error: [ERR_UNSUPPORTED_DIR_IMPORT] Directory import 'file:///" -- run wording/dir
check "wording: bare specifier"  1 'error: Import "bare-specifier" not a dependency
    at file:///' -- run wording/bare.ts
check "wording: json static"     1 'but identified a Json module. Consider importing Json modules with an import attribute with the type of "json".' -- run wording/json_static.ts
check "wording: json dynamic"    1 'Attempted to load JSON module without specifying "type": "json" attribute' -- run wording/json_dynamic.ts
check "wording: json entry"      1 'error: Attempted to load JSON module without specifying "type": "json"' -- run wording/data.json
check "wording: raw import without flag" 1 'The import attribute type of "bytes" is unsupported.' -- run wording/bytes_static.ts
check "wording: extensionless is TS" 0 "typescript" -- run wording/extensionless
check "wording: .// is normalized" 0 "4"          -- run wording/cycle/b.js
check "wording: data: import map" 0 "from data import map" \
  -- run "--import-map=data:application/json;base64,eyJpbXBvcnRzIjp7Im1hcHBlZCI6ImRhdGE6dGV4dC9qYXZhc2NyaXB0LGNvbnNvbGUubG9nKCdmcm9tIGRhdGEgaW1wb3J0IG1hcCcpIn19" wording/mapped.ts
check "wording: missing import map" 1 "error: Unable to load 'file:///" -- run --import-map=wording/nope.json wording/mapped.ts
check "wording: --seed"          0 "0.8088855827429792" -- eval --seed=100 "console.log(Math.random())"
check "wording: --unsafe-proto"  0 "hi" -- run --unsafe-proto hello.js
DENO_V8_FLAGS=--expose-gc check "wording: DENO_V8_FLAGS" 0 "function" -- eval "console.log(typeof gc)"
check "wording: failed dynamic import is cached" 0 "fail
fail" -- run -A wording/dynamic_cached.js
