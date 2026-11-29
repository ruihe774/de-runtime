#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Runs the PTY tests ported from upstream's integration tests (tests.py). Use run.sh.

  main.py [--bin=<path>] [--filter=<substr>]... [--jobs=<n>] [--update-expectations]

--filter selects the tests whose name contains any of the substrings; the run fails if
none matches. --jobs is an integer >= 1 (default: cpu count, max 8).
Tests that fail must be listed in expectations.json with a reason; the run fails on a new
failure, on a listed test that now passes (unless its reason starts with "flaky") and, on
a full run, on a listed name that is not a test (any more).
Each test gets cwd tests/testdata, an empty DE_RUNTIME_DIR and NO_COLOR=1, and is retried up
to 3 times (upstream marks all of these `#[test(flaky)]`).
"""
import concurrent.futures
import json
import os
import shutil
import sys
import tempfile
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import tests  # noqa: E402
from ptylib import Pty  # noqa: E402

EXPECTATIONS = os.path.join(HERE, "expectations.json")
ATTEMPTS = 3

USAGE = "usage: main.py [--bin=p] [--filter=x] [--jobs=n] [--update-expectations]"


def usage(message):
    print(f"{message}\n{USAGE}", file=sys.stderr)
    sys.exit(2)


opts = {"bin": os.environ.get("DE_RUNTIME", os.path.join(ROOT, "target/debug/de-runtime")),
        "filters": [], "jobs": min(os.cpu_count() or 4, 8), "update": False}
for arg in sys.argv[1:]:
    key, eq, value = arg.removeprefix("--").partition("=")
    if not arg.startswith("--"): usage(f"unexpected argument {arg}")
    elif key == "bin" and value: opts["bin"] = os.path.abspath(value)
    elif key == "filter" and eq: opts["filters"].append(value)
    elif key == "jobs":
        if not (value.isdigit() and int(value) >= 1):
            usage(f"--jobs needs an integer >= 1, got {value if eq else 'no value'}")
        opts["jobs"] = int(value)
    elif key == "update-expectations" and not eq: opts["update"] = True
    else: usage(f"unknown option {arg}")
if opts["update"] and opts["filters"]:
    usage("--update-expectations needs a full run (no --filter)")


def run_once(args, env_extra, fn):
    tmp = tempfile.mkdtemp(prefix="pty_runner_")
    try:
        env = {k: v for k, v in os.environ.items() if k not in ("DENO_TRACE_PERMISSIONS", "DENO_NO_PROMPT")}
        env.update({"NO_COLOR": "1", "DENO_NO_UPDATE_CHECK": "1", "DE_RUNTIME_DIR": tmp, "TERM": "xterm"})
        env.update(env_extra)
        console = Pty(opts["bin"], args, os.path.join(ROOT, "tests/testdata"), env)
        try:
            fn(console)
        finally:
            console.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def run_test(test):
    name, args, env, fn = test
    error = None
    for attempt in range(ATTEMPTS):
        try:
            run_once(args, env, fn)
            return name, None
        except BaseException:  # noqa: BLE001
            error = traceback.format_exc()
    return name, error


selected = [t for t in tests.TESTS if not opts["filters"] or any(f in t[0] for f in opts["filters"])]
if not selected:
    print("no test name contains " + " or ".join(f"--filter={f}" for f in opts["filters"]))
    sys.exit(1)
with open(EXPECTATIONS) as f:
    known = json.load(f)
with concurrent.futures.ThreadPoolExecutor(opts["jobs"]) as pool:
    results = dict(pool.map(run_test, selected))

failed, fixed, passed = [], [], 0
for name, _, _, _ in selected:
    err, reason = results[name], known.get(name)
    if err is None:
        if reason is not None and not reason.startswith("flaky"):
            fixed.append(name)
        passed += 1
        print(f"ok   {name}")
    elif reason is not None:
        print(f"known failure {name}: {reason}")
    else:
        failed.append(name)
        print(f"FAIL {name}\n{err}")

if opts["update"]:
    new = {n: known.get(n, "TODO: not root-caused") for n, _, _, _ in tests.TESTS if results[n] is not None}
    with open(EXPECTATIONS, "w") as f:
        json.dump(new, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"updated {EXPECTATIONS}")
    sys.exit(0)
for n in fixed:
    print(f"FIXED {n}: listed in expectations.json but passes now")
names = {t[0] for t in tests.TESTS}
stale = [] if opts["filters"] else [n for n in known if n not in names]
for n in stale:
    print(f"STALE {n}: listed in expectations.json but not a test in tests.py")
known_failures = sum(1 for n in results if results[n] and n in known)
print(f"\n{len(results)} run: {passed} passed, {len(failed)} failed, {known_failures} known failures, {len(fixed)} fixed")
sys.exit(1 if failed or fixed or stale else 0)
