#!/usr/bin/env python3
"""Issue 22956 pty probe.

Runs `<binary> eval <code>` on a fresh pseudo-terminal, waits for the built-in
prompt to be displayed, sends Ctrl+D (0x04, the terminal EOF character on a
canonical tty), then records the exact bytes the program wrote before exiting.

Usage: pty_ctrl_d.py <binary> <code>
"""
import json
import os
import pty
import select
import signal
import sys
import time

binary, code = sys.argv[1], sys.argv[2]

pid, fd = pty.fork()
if pid == 0:
    os.execve(binary, [binary, "eval", code], dict(os.environ))

out = b""
sent = False
timed_out = False
status = None
deadline = time.monotonic() + 8.0

def drain(wait):
    global out
    while True:
        ready, _, _ = select.select([fd], [], [], wait)
        if not ready:
            return
        try:
            chunk = os.read(fd, 4096)
        except OSError:  # child closed its side of the pty (EIO on Linux)
            return
        if not chunk:
            return
        out += chunk

while time.monotonic() < deadline:
    if not sent and (b"Prompt " in out or b"[y/N] " in out):
        time.sleep(0.2)  # let the prompt reach the terminal first
        os.write(fd, b"\x04")
        sent = True
    done, st = os.waitpid(pid, os.WNOHANG)
    if done:
        status = st
        drain(0.1)
        break
    drain(0.05)

if status is None:
    timed_out = True
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    _, status = os.waitpid(pid, 0)
    drain(0.05)

result = {
    "code": code,
    "sent_ctrl_d": sent,
    "timed_out": timed_out,
    "exit_code": os.waitstatus_to_exitcode(status),
    "stdout_stderr_bytes_repr": repr(out),
}
print(json.dumps(result))
