#!/usr/bin/env python3
"""Issue 18240 Linux control: feed the UTF-8 encoding of a non-ASCII char to
the stdin read paths. Windows-only defect cannot be executed here."""
import os
import subprocess
import sys

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
CASE = "/tmp/de-runtime-repro-20261203-c09b8580/cases/18240"

for script, payload, label in [
    ("repro_read.js", "ÿ".encode(), "read"),
    ("repro_readsync.js", "ÿ".encode(), "readSync"),
    ("repro_read.js", "啊".encode(), "read-cjk"),
]:
    cache = os.path.join(CASE, f"cache_{label}")
    os.makedirs(cache, exist_ok=True)
    env = dict(os.environ, DE_RUNTIME_DIR=cache)
    p = subprocess.run(
        [BIN, "run", "--no-prompt", os.path.join(CASE, script)],
        input=payload,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        timeout=15,
    )
    print(
        f"[{label}] input_utf8={list(payload)} rc={p.returncode} "
        f"stdout={p.stdout.decode(errors='replace').strip()!r} "
        f"stderr={p.stderr.decode(errors='replace').strip()[:200]!r}"
    )
