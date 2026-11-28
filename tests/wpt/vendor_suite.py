#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Vendors the part of web-platform-tests that tests/wpt runs.

    git clone --filter=blob:none --no-checkout https://github.com/web-platform-tests/wpt /tmp/wpt
    git -C /tmp/wpt checkout <commit>      # the full tree; tools/third_party needs no sparse tricks
    tests/wpt/vendor_suite.py /tmp/wpt     # run from the repository root

Copies the directories listed in INCLUDE (minus EXCLUDE) into
`tests/wpt/suite/` and records the commit in `tests/wpt/suite/VERSION`.
Upstream Deno used a git submodule of the whole suite (~1 GB); this fork is
self-contained, so only the tests we run, the support files they load and the
Python tooling that serves them are kept. After a bump, regenerate the
manifest (`tests/wpt/wpt.ts setup`) and the expectations (`wpt.ts update`).
"""
import fnmatch
import os
import shutil
import subprocess
import sys

DEST = "tests/wpt/suite"

# Paths (relative to the wpt root) that are copied entirely.
INCLUDE = [
  # Test directories (each has tests that run; see tests/wpt/runner/expectations).
  "FileAPI",
  "WebCryptoAPI",
  "compression",
  "console",
  "css/geometry",
  "dom",
  "encoding",
  "eventsource",
  "fetch",
  "hr-time",
  "html/infrastructure",
  "html/resources",
  "html/semantics/scripting-1",
  "html/webappapis",
  "mimesniff",
  "streams",
  "url",
  "urlpattern",
  "user-timing",
  "wasm",
  "web-locks",
  "webidl",
  "webmessaging",
  "websockets",
  "workers",
  "xhr",
  # Files the tests load.
  "common",
  "resources",
  "interfaces",
  "images",
  # The server and manifest tooling (`wpt serve`, `wpt manifest`).
  "tools",
  "docs/commands.json",
  "tools/ci/__init__.py",
  "tools/ci/make_hosts_file.py",
  "wpt",
  "wpt.py",
  "LICENSE.md",
  "lint.ignore",
]

# Patterns matched against every path component and every relative path.
EXCLUDE = [
  # Legacy multi-byte encodings: every test in them is disabled in the
  # expectations (the largest part of encoding/).
  "encoding/legacy-mb-japanese",
  "encoding/legacy-mb-korean",
  "encoding/legacy-mb-tchinese",
  # WebAssembly core spec tests (46 MB) exercise V8's engine, not this runtime.
  "wasm/core",
  # Tooling that `wpt serve` / `wpt manifest` do not need.
  "tools/wave",
  "tools/docker",
  "tools/ci",
  "tools/lint",
  "tools/runner",
  "tools/wptrunner",
  "tools/webdriver",
  "tools/iaccessible2",
  "tools/web_features",
  "tools/third_party/pytest",
  "tools/third_party/pytest-asyncio",
  "tools/third_party/pluggy",
  "tools/third_party/iniconfig",
  "tools/third_party/pdf_js",
  "tools/third_party/tooltool",
  # Tests and docs bundled inside the third-party packages (hpack: 55 MB).
  "tools/third_party/*/test",
  "tools/third_party/*/tests",
  "tools/third_party/*/docs",
  "tools/third_party/*/doc",
  "*/__pycache__",
]


def excluded(rel):
  return any(fnmatch.fnmatch(rel, pat) for pat in EXCLUDE)


def copy(src_root, rel):
  src = os.path.join(src_root, rel)
  if not os.path.exists(src):
    sys.exit(f"{rel} does not exist in {src_root}")
  if os.path.isfile(src):
    os.makedirs(os.path.dirname(os.path.join(DEST, rel)) or DEST, exist_ok=True)
    shutil.copy2(src, os.path.join(DEST, rel))
    return
  for dirpath, dirnames, filenames in os.walk(src):
    here = os.path.relpath(dirpath, src_root)
    dirnames[:] = [d for d in dirnames if not excluded(os.path.join(here, d))]
    os.makedirs(os.path.join(DEST, here), exist_ok=True)
    for name in filenames:
      if not excluded(os.path.join(here, name)):
        shutil.copy2(os.path.join(dirpath, name), os.path.join(DEST, here, name),
                     follow_symlinks=False)


def main():
  if len(sys.argv) != 2:
    sys.exit(__doc__)
  src = os.path.abspath(sys.argv[1])
  if not os.path.isfile(os.path.join(src, "wpt.py")):
    sys.exit(f"{src} does not look like a web-platform-tests checkout")
  commit = subprocess.check_output(
    ["git", "-C", src, "rev-parse", "HEAD"], text=True
  ).strip()
  shutil.rmtree(DEST, ignore_errors=True)
  for rel in INCLUDE:
    copy(src, rel)
  # `wpt` loads the commands.json of every directory in tools/wpt/paths, also
  # of the tools we excluded.
  with open(os.path.join(src, "tools/wpt/paths")) as f:
    for path in (line.strip() for line in f if line.strip()):
      copy(src, os.path.join(path, "commands.json"))
  with open(os.path.join(DEST, "VERSION"), "w") as f:
    f.write(f"https://github.com/web-platform-tests/wpt {commit}\n")
  total = sum(
    os.path.getsize(os.path.join(d, f))
    for d, _, fs in os.walk(DEST)
    for f in fs
    if not os.path.islink(os.path.join(d, f))
  )
  print(f"vendored {DEST}: {total / 1e6:.1f} MB ({commit[:8]})")


main()
