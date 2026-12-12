#!/usr/bin/env python3 -I
"""Drive de-runtime on a pty so the permission prompter is active.

Usage: pty_prompt.py <binary> <case-dir> <script> <arg>
Reads the prompt output and answers "y" once "Allow?" appears.
"""
import os
import pty
import select
import subprocess
import sys
import time

binary, case_dir, script, arg = sys.argv[1:5]
master, slave = pty.openpty()
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(case_dir, ".deno")
proc = subprocess.Popen(
    [binary, "run", script, arg],
    stdin=slave,
    stdout=slave,
    stderr=slave,
    env=env,
    close_fds=True,
)
os.close(slave)

out = b""
sent = False
deadline = time.time() + 15
timed_out = False
while time.time() < deadline:
    ready, _, _ = select.select([master], [], [], 0.2)
    if ready:
        try:
            data = os.read(master, 4096)
        except OSError:
            break
        if not data:
            break
        out += data
        if not sent and out.count(b"Allow?") > 0 and out.rstrip().endswith(b">"):
            # The prompt flushes pending input once it has been displayed;
            # wait until it is on the terminal before answering.
            time.sleep(0.3)
            os.write(master, b"y\n")
            sent = True
    if proc.poll() is not None:
        for _ in range(20):
            ready, _, _ = select.select([master], [], [], 0.1)
            if not ready:
                break
            try:
                data = os.read(master, 4096)
            except OSError:
                break
            if not data:
                break
            out += data
        break
else:
    timed_out = True
    proc.kill()

if timed_out:
    print("[pty driver] TIMEOUT after 15s")
print(out.decode("utf-8", "replace"))
print("[pty driver] answer_sent=%s exit=%s" % (sent, proc.wait()))
