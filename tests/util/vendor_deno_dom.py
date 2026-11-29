#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Vendors @b-fuze/deno-dom (wasm build) from jsr.io into tests/util/deno_dom/.

    tests/util/vendor_deno_dom.py          # run from the repository root

The WPT runner (tests/wpt/runner/runner.ts) parses test pages with it, and
de-runtime has no `jsr:` imports. The script downloads the entry point,
every file it reaches through relative imports, and the package's LICENSE
(MIT, © b-fuze), so the vendored copy keeps its license. The import map maps
`jsr:@b-fuze/deno-dom@<version>/wasm` to the vendored entry point.
"""
import json
import os
import re
import shutil
import sys
import urllib.request

VERSION = "0.1.56"
BASE = f"https://jsr.io/@b-fuze/deno-dom/{VERSION}"
ENTRY = "/deno-dom-wasm.ts"
# Imported by the .wasm module itself, so not visible in the JS imports.
EXTRA = ["/build/deno-wasm/env.js", "/build/deno-wasm/wbg.js", "/LICENSE"]
DEST = "tests/util/deno_dom"
IMPORT = re.compile(
  r"""(?:from|import)\s*\(?\s*["'](\.[^"']+)["']|new URL\(\s*["'](\.[^"']+)["']"""
)


def fetch(path):
  request = urllib.request.Request(BASE + path, headers={"User-Agent": "curl/8"})
  with urllib.request.urlopen(request) as response:
    return response.read()


def main():
  shutil.rmtree(DEST, ignore_errors=True)
  todo, seen = [ENTRY, *EXTRA], set()
  while todo:
    path = todo.pop()
    if path in seen:
      continue
    seen.add(path)
    data = fetch(path)
    os.makedirs(os.path.dirname(DEST + path), exist_ok=True)
    with open(DEST + path, "wb") as f:
      f.write(data)
    if path.endswith((".ts", ".js")):
      for m in IMPORT.finditer(data.decode("utf-8", errors="replace")):
        rel = m.group(1) or m.group(2)
        todo.append(os.path.normpath(os.path.join(os.path.dirname(path), rel)))
  with open(os.path.join(DEST, "VERSION"), "w") as f:
    f.write(f"{BASE}\n")
  imports = {}
  if os.path.exists("import_map.json"):
    imports = json.load(open("import_map.json"))["imports"]
  imports[f"jsr:@b-fuze/deno-dom@{VERSION}/wasm"] = f"./{DEST}{ENTRY}"
  with open("import_map.json", "w") as f:
    json.dump({"imports": dict(sorted(imports.items()))}, f, indent=2)
    f.write("\n")
  size = sum(os.path.getsize(os.path.join(d, n)) for d, _, ns in os.walk(DEST) for n in ns)
  print(f"vendored {len(seen)} files, {size / 1e6:.1f} MB")


main()
