#!/usr/bin/env python3
"""Drive the SIGINT unload check (issue 11752) on the supplied binary.

Usage: sigint_driver.py <binary> <script> <mode: sigint|normal>
Sends SIGINT after the script prints READY (sigint mode) or lets it exit.
"""
import json
import os
import signal
import subprocess
import sys
import time

binary, script, mode = sys.argv[1], sys.argv[2], sys.argv[3]
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(os.path.dirname(os.path.abspath(__file__)), "de_runtime_dir")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)

cmd = [binary, "run", "--no-prompt", script]
proc = subprocess.Popen(
    cmd,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True,
    env=env,
    start_new_session=True,  # own process group for clean signal delivery
)

# Wait for READY on stdout, bounded.
deadline = time.time() + 10
ready = False
lines = []
while time.time() < deadline:
    line = proc.stdout.readline()
    if line:
        lines.append(line.rstrip("\n"))
        if "READY" in line:
            ready = True
            break
    elif proc.poll() is not None:
        break

sent = False
if ready and mode == "sigint":
    time.sleep(0.3)
    os.kill(proc.pid, signal.SIGINT)
    sent = True

try:
    out, err = proc.communicate(timeout=10)
except subprocess.TimeoutExpired:
    proc.kill()
    out, err = proc.communicate()
    print(json.dumps({"timeout": True}))

print(json.dumps({
    "cmd": cmd,
    "mode": mode,
    "ready": ready,
    "sigint_sent": sent,
    "returncode": proc.returncode,
    "returncode_meaning": (
        f"terminated by signal {-proc.returncode}" if proc.returncode < 0 else "normal exit"
    ),
    "stdout": "\n".join(lines + out.splitlines()),
    "stderr": err,
}, indent=2))
