#!/usr/bin/env python3
# Copyright 2018-2026 the Deno authors. MIT license.
"""Self-test of the pty runner (ptylib.py, main.py). Use `run.sh --selftest`.

Checks that main.py rejects a bad --jobs and a filter that matches nothing, that a
program run by `Pty` has the pty as controlling terminal (as upstream's driver sets
it up), and that `Pty.close()` also kills the processes the program started.
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from ptylib import Pty  # noqa: E402

failures = 0


def check(name, ok, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {name}")
    if not ok:
        failures += 1
        print("\n".join(f"     | {line}" for line in detail.splitlines()))


def main_py(*args):
    p = subprocess.run([sys.executable, os.path.join(HERE, "main.py"), *args], capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


code, out = main_py("--filter=no-such-test")
check("a filter that matches no test fails the run", code == 1 and "no test name contains --filter=no-such-test" in out, out)
for bad in ("--jobs=0", "--jobs", "--jobs=x"):
    code, out = main_py(bad, "--filter=no-such-test")
    check(f"{bad} is rejected", code == 2 and "--jobs needs an integer >= 1" in out, out)

console = Pty("/bin/sh", ["-c", "exec 3</dev/tty && echo ctty-ok"], HERE, dict(os.environ))
try:
    console.expect("ctty-ok")
    check("the pty is the controlling terminal", True)
except AssertionError as e:
    check("the pty is the controlling terminal", False, str(e))
finally:
    console.close()


def gone(pid):
    """The process has exited (possibly not reaped yet)."""
    try:
        with open(f"/proc/{pid}/stat") as f:
            return f.read().rsplit(")", 1)[1].split()[0] == "Z"
    except FileNotFoundError:
        return True


# The `sleep` ignores SIGHUP, so the hangup of the terminal does not end it: only
# killing the process group does.
console = Pty("/bin/sh", ["-c", "trap '' HUP; sleep 37 & echo pid=$!; wait"], HERE, dict(os.environ))
try:
    console.expect("pid=")
    pid = int(console.read_until("\n").strip())
finally:
    console.close()
deadline = time.monotonic() + 5
while not gone(pid) and time.monotonic() < deadline:
    time.sleep(0.05)
check("close() kills what the program started", gone(pid), f"pid {pid} still running")

print(f"\npty runner self-test: {'failed' if failures else 'ok'}")
sys.exit(1 if failures else 0)
