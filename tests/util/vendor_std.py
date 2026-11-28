#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Vendors the part of denoland/deno_std the tests import.

    git clone https://github.com/denoland/deno_std /tmp/deno_std
    git -C /tmp/deno_std checkout <commit>
    tests/util/vendor_std.py /tmp/deno_std      # run from the repository root

It scans the test sources for `@std/...` specifiers, follows the imports of
the std files they pull in, then rewrites `tests/util/std/` (only the files
reached, plus the license) and the `@std/*` entries of `import_map.json` (only
the specifiers used); other entries in the import map are kept.
Re-run it after a test starts importing another `@std/*` module, or to bump
std. The checkout's commit is recorded in `tests/util/std/VERSION`.
"""
import json
import os
import re
import shutil
import subprocess
import sys

SCAN_ROOTS = ["tests/unit", "tests/harness", "tests/wpt"]
DEST = "tests/util/std"
IMPORT = re.compile(r"""(?:from|import)\s*\(?\s*["']([^"']+)["']""")
SOURCE = (".ts", ".js", ".mjs", ".tsx")


def main():
  if len(sys.argv) != 2:
    sys.exit(__doc__)
  src = os.path.abspath(sys.argv[1])
  if not os.path.isdir(os.path.join(src, "assert")):
    sys.exit(f"{src} does not look like a deno_std checkout")

  exports = {}  # "@std/pkg/sub" -> path relative to the checkout

  def lookup(spec):
    if not spec.startswith("@std/"):
      return None
    if spec not in exports:
      pkg, _, sub = spec[len("@std/"):].partition("/")
      meta = os.path.join(src, pkg, "deno.json")
      if not os.path.isfile(meta):
        return None
      table = json.load(open(meta))["exports"]
      target = table.get("./" + sub if sub else ".")
      if target is None:
        return None
      exports[spec] = os.path.normpath(os.path.join(pkg, target))
    return exports[spec]

  used = {}  # specifier -> std-relative path
  files = set()  # std-relative paths to copy

  def visit_std(rel):
    if rel in files:
      return
    files.add(rel)
    if not rel.endswith(SOURCE):
      return
    text = open(os.path.join(src, rel), errors="replace").read()
    for spec in IMPORT.findall(text):
      if spec.startswith("."):
        target = os.path.normpath(os.path.join(os.path.dirname(rel), spec))
        if os.path.isfile(os.path.join(src, target)):
          visit_std(target)
      elif lookup(spec):
        used[spec] = exports[spec]
        visit_std(exports[spec])

  for root in SCAN_ROOTS:
    for dirpath, _, names in os.walk(root):
      for name in names:
        if not name.endswith(SOURCE):
          continue
        text = open(os.path.join(dirpath, name), errors="replace").read()
        for spec in IMPORT.findall(text):
          if lookup(spec):
            used[spec] = exports[spec]
            visit_std(exports[spec])

  shutil.rmtree(DEST, ignore_errors=True)
  for rel in sorted(files):
    os.makedirs(os.path.join(DEST, os.path.dirname(rel)), exist_ok=True)
    shutil.copy(os.path.join(src, rel), os.path.join(DEST, rel))
  shutil.copy(os.path.join(src, "LICENSE"), os.path.join(DEST, "LICENSE"))
  commit = subprocess.check_output(
    ["git", "-C", src, "rev-parse", "HEAD"], text=True
  ).strip()
  with open(os.path.join(DEST, "VERSION"), "w") as f:
    f.write(f"https://github.com/denoland/deno_std {commit}\n")

  imports = {k: f"./{DEST}/{v}" for k, v in sorted(used.items())}
  # Keep the hand-written entries (shims for `node:` modules, ...).
  try:
    old = json.load(open("import_map.json"))["imports"]
  except FileNotFoundError:
    old = {}
  imports.update({k: v for k, v in old.items() if not k.startswith("@std/")})
  imports = dict(sorted(imports.items()))
  with open("import_map.json", "w") as f:
    json.dump({"imports": imports}, f, indent=2)
    f.write("\n")
  print(f"vendored {len(files)} files, {len(imports)} specifiers ({commit[:8]})")


main()
