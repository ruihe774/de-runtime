#!/usr/bin/env python3
"""Issue 18168 platform analogue: give the runtime a write-only terminal as
stdout and query Deno.isatty() on it. The reported defect is Windows-only and
cannot be exercised by the Linux binary; this records the Linux behavior of
the same retained is_terminal code path.
Usage: python3 -I linux_write_only_tty.py <binary> <repro.js>
"""
import os
import pty
import subprocess
import sys

binary, repro = sys.argv[1], sys.argv[2]
master, slave = pty.openpty()
try:
    name = os.ttyname(slave)
    wfd = os.open(name, os.O_WRONLY)  # write-only terminal handle
    try:
        env = dict(os.environ)
        env["DE_RUNTIME_DIR"] = os.path.join(os.path.dirname(repro), ".de-runtime")
        proc = subprocess.run(
            [binary, "run", "--no-prompt", repro],
            stdout=wfd,
            stderr=subprocess.PIPE,
            text=True,
            timeout=20,
            env=env,
        )
    finally:
        os.close(wfd)
    print(f"pty={name} exit={proc.returncode}")
    print("stderr:", proc.stderr.strip())
finally:
    os.close(master)
    os.close(slave)
