#!/usr/bin/env python3
"""Issue 35655 adapted: repeat Worker.terminate() + coverage runs and inspect
the raw coverage JSON files for truncation or omission."""
import glob
import json
import os
import shutil
import subprocess
import sys
import time

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
CASE = "/tmp/de-runtime-repro-20261203-c09b8580/cases/35655"
ROOT = "/tmp/de-runtime-repro-20261203-c09b8580/artifacts/35655"
N = 25


def one(i, script):
    cov = os.path.join(ROOT, f"cov_{i}")
    cache = os.path.join(ROOT, f"cache_{i}")
    shutil.rmtree(cov, ignore_errors=True)
    shutil.rmtree(cache, ignore_errors=True)
    os.makedirs(cov)
    os.makedirs(cache)
    env = dict(os.environ, DE_RUNTIME_DIR=cache)
    t0 = time.monotonic()
    p = subprocess.run(
        [
            BIN,
            "run",
            "--no-prompt",
            f"--allow-read={CASE}",
            f"--coverage={cov}",
            os.path.join(CASE, script),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        timeout=20,
    )
    elapsed = time.monotonic() - t0
    files = sorted(glob.glob(os.path.join(cov, "*.json")))
    statuses = []
    worker = False
    for f in files:
        try:
            with open(f, "rb") as fh:
                raw = fh.read()
            d = json.loads(raw)
            url = d.get("url", "")
            if url.endswith("/worker.js"):
                worker = True
            statuses.append(("valid", os.path.basename(f), len(raw)))
        except Exception as e:
            statuses.append(("INVALID", os.path.basename(f), f"{type(e).__name__}: {e}"))
    return {
        "run": i,
        "script": script,
        "rc": p.returncode,
        "elapsed": round(elapsed, 3),
        "n_files": len(files),
        "worker_file": worker,
        "statuses": statuses,
        "stderr": p.stderr.decode(errors="replace")[:300],
    }


results = [one(i, "main.js") for i in range(N)]
n_worker = sum(1 for r in results if r["worker_file"])
n_invalid = sum(1 for r in results if any(s[0] == "INVALID" for s in r["statuses"]))
n_zero = sum(1 for r in results if r["n_files"] == 0)
print(f"immediate-exit runs={N} worker_coverage_present={n_worker} invalid_json_runs={n_invalid} no_files_runs={n_zero}")
for r in results:
    print(json.dumps(r, sort_keys=True))

# Positive control: leave the main module alive 1s after terminate.
controls = [one(1000 + i, "main_delay.js") for i in range(3)]
n_worker_c = sum(1 for r in controls if r["worker_file"])
n_invalid_c = sum(1 for r in controls if any(s[0] == "INVALID" for s in r["statuses"]))
print(f"delay-control runs={len(controls)} worker_coverage_present={n_worker_c} invalid_json_runs={n_invalid_c}")
for r in controls:
    print(json.dumps(r, sort_keys=True))
