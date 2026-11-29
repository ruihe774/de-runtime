#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Vendors the part of upstream's `tests/specs` that tests/specs_runner runs.

    tests/util/vendor_specs.py [<git ref>]      # run from the repository root

The spec tests (`__test__.jsonc` + `.out` files + the scripts they run) were
deleted with the other tools in the fork commit. This restores the
directories listed in INCLUDE from a ref of the repository (default: the parent
of the fork commit; `git fetch upstream` first to use an upstream ref) into
`tests/specs/` and records the commit in `tests/specs/VERSION`.

Which specs actually run is decided by tests/specs_runner (see its README);
this script copies the whole directories so a bump is a plain re-run.
"""
import os
import shutil
import subprocess
import sys

DEST = "tests/specs"
DEFAULT_REF = "f3a58ceab4a07d82ab3f89141f272507f7397a3b"  # parent of the fork commit
INCLUDE = ["run", "permission", "worker", "serve", "cert"]


def main():
  ref = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_REF
  commit = subprocess.check_output(
    ["git", "rev-parse", "--verify", ref + "^{commit}"], text=True).strip()
  if os.path.isdir(DEST):
    shutil.rmtree(DEST)
  os.makedirs(DEST)
  paths = [f"tests/specs/{d}" for d in INCLUDE]
  archive = subprocess.Popen(["git", "archive", commit, *paths],
                             stdout=subprocess.PIPE)
  subprocess.check_call(["tar", "-x"], stdin=archive.stdout)
  if archive.wait() != 0:
    sys.exit("git archive failed")
  with open(os.path.join(DEST, "VERSION"), "w") as f:
    f.write(commit + "\n")
  print(f"vendored {', '.join(INCLUDE)} from {commit}")


main()
