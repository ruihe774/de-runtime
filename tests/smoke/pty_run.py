#!/usr/bin/env python3
"""Runs a command on a pseudo-terminal and answers its permission prompts.

  pty_run.py <answers> <command> [args...]

The k-th `Allow?` prompt gets the k-th character of <answers> (y, n or A), and
a prompt past the end gets `n`. The terminal output (stdin and stderr are the
terminal, so the prompts show up) goes to stdout without carriage returns, and
the exit code is the command's.
"""
import os
import pty
import select
import signal
import sys
import time

answers, argv = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execv(argv[0], argv)
out = b""
seen = 0  # prompts answered
status = None  # set once the command has exited
deadline = time.time() + 30
while time.time() < deadline:
    ready, _, _ = select.select([fd], [], [], 1)
    if not ready:
        # Something the command started may hold the terminal open after it exited.
        done, st = os.waitpid(pid, os.WNOHANG)
        if done:
            status = st
            break
        continue
    try:
        chunk = os.read(fd, 4096)
    except OSError:  # the child closed the terminal
        break
    if not chunk:
        break
    out += chunk
    if out.count(b"Allow?") > seen and out.rstrip().endswith(b">"):
        # The prompt discards pending input once it is displayed: let it get
        # there before answering.
        time.sleep(0.3)
        os.write(fd, (answers[seen] if seen < len(answers) else "n").encode() + b"\n")
        seen += 1
        out += b"\n"
# pty.fork() made the command a session (and process group) leader: killing the group
# also kills what it started, so that nothing outlives it.
def kill_group():
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


if status is None and time.time() >= deadline:
    out += b"\npty_run.py: timed out, killing the command\n"
    kill_group()
if status is None:
    _, status = os.waitpid(pid, 0)
kill_group()
sys.stdout.write(out.decode(errors="replace").replace("\r", ""))
sys.exit(os.waitstatus_to_exitcode(status))
