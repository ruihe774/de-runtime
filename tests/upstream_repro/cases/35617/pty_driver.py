#!/usr/bin/env python3
"""Run a command on a pty, answer permission prompts with 'n', report what
happened. Usage: python3 -I pty_driver.py <timeout-seconds> <cmd> [args...]
"""
import os
import pty
import select
import signal
import sys
import time

timeout = float(sys.argv[1])
argv = sys.argv[2:]

pid, fd = pty.fork()
if pid == 0:
    os.execv(argv[0], argv)

out = b""
prompts = 0
status = None
deadline = time.time() + timeout
while time.time() < deadline:
    ready, _, _ = select.select([fd], [], [], 0.5)
    if not ready:
        done, st = os.waitpid(pid, os.WNOHANG)
        if done:
            status = st
            break
        continue
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
    if out.count(b"Allow?") > prompts and out.rstrip().endswith(b">"):
        time.sleep(0.3)
        os.write(fd, b"n\n")
        prompts += 1

def kill_group():
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass

timed_out = False
if status is None and time.time() >= deadline:
    timed_out = True
    kill_group()
if status is None:
    _, status = os.waitpid(pid, 0)
kill_group()

code = os.waitstatus_to_exitcode(status)
sys.stdout.write(out.decode(errors="replace").replace("\r", ""))
print(f"\n[pty] prompts_answered={prompts} timed_out={timed_out} exit={code}")
