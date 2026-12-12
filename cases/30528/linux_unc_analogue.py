#!/usr/bin/env python3
"""Issue 30528 platform analogue: create a file literally named
'\\\\networked\\file.json' (a valid single filename on Linux) and run the
copyFile repro with read/write permission limited to the case directory.
The reported UNC permission escalation is Windows-only.
Usage: python3 -I linux_unc_analogue.py <binary> <case-dir>
"""
import os
import subprocess
import sys

binary, case_dir = sys.argv[1], sys.argv[2]
name = "\\\\networked\\file.json"
path = os.path.join(case_dir, name)
with open(path, "w", encoding="utf-8") as f:
    f.write("hello-unc\n")
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(case_dir, ".de-runtime")
proc = subprocess.run(
    [
        binary, "run", "--no-prompt",
        f"--allow-read={case_dir}",
        f"--allow-write={case_dir}",
        os.path.join(case_dir, "repro.js"),
    ],
    cwd=case_dir,
    capture_output=True,
    text=True,
    timeout=20,
    env=env,
)
print(f"literal filename={name!r} exists={os.path.exists(path)}")
print(f"exit={proc.returncode}")
print("stdout:", proc.stdout.strip())
print("stderr:", proc.stderr.strip())
