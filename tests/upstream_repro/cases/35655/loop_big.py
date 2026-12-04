#!/usr/bin/env python3
"""Issue 35655 amplified case: a larger worker module makes the worker's
coverage write bigger, widening the terminate/exit race window."""
import glob
import json
import os
import shutil
import subprocess
import time

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
CASE = "/tmp/de-runtime-repro-20261203-c09b8580/cases/35655"
ROOT = "/tmp/de-runtime-repro-20261203-c09b8580/artifacts/35655/big"


def one(i, script, tag):
    cov = os.path.join(ROOT, f"cov_{tag}_{i}")
    cache = os.path.join(ROOT, f"cache_{tag}_{i}")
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
        timeout=60,
    )
    elapsed = time.monotonic() - t0
    files = sorted(glob.glob(os.path.join(cov, "*.json")))
    worker = False
    invalid = []
    sizes = []
    for f in files:
        try:
            with open(f, "rb") as fh:
                raw = fh.read()
            d = json.loads(raw)
            sizes.append(len(raw))
            if d.get("url", "").endswith("/worker_big.js"):
                worker = True
        except Exception as e:
            invalid.append(f"{os.path.basename(f)}: {type(e).__name__}: {e}")
    return {
        "tag": tag,
        "run": i,
        "rc": p.returncode,
        "elapsed": round(elapsed, 3),
        "n_files": len(files),
        "worker_coverage": worker,
        "invalid_json": invalid,
        "sizes": sizes,
        "stdout": p.stdout.decode(errors="replace").strip().splitlines()[-2:],
        "stderr": p.stderr.decode(errors="replace")[:200],
    }


N = 15
results = [one(i, "main_big.js", "imm") for i in range(N)]
n_worker = sum(1 for r in results if r["worker_coverage"])
n_invalid = sum(1 for r in results if r["invalid_json"])
print(
    f"big-worker immediate-exit runs={N} worker_coverage_present={n_worker} "
    f"invalid_json_runs={n_invalid} missing_worker_runs={N - n_worker}"
)
for r in results:
    print(json.dumps(r, sort_keys=True))

controls = [one(i, "main_big_delay.js", "ctl") for i in range(3)]
n_worker_c = sum(1 for r in controls if r["worker_coverage"])
print(
    f"big-worker delay-control runs={len(controls)} worker_coverage_present={n_worker_c}"
)
for r in controls:
    print(json.dumps(r, sort_keys=True))
