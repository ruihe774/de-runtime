#!/usr/bin/env python3 -I
"""Driver for issue 27560.

Starts the de-runtime watcher, then creates files from this process (outside
the runtime) after the watch is established:

  * a regular file inside the watched dir (positive control: must be reported)
  * a symlink inside the watched dir whose target is outside it (reported bug:
    its canonical path escapes the watched path, so the event is dropped)

Usage: driver.py <de-runtime binary> <case dir> <artifact dir> <scenario>
scenario is "regular", "symlink", or "both".
"""
import json
import os
import shutil
import subprocess
import sys
import time

BIN, CASE, ART, SCENARIO = sys.argv[1:5]
root = os.path.join(CASE, "sandbox")
watch_dir = os.path.join(root, "watch")
outside_dir = os.path.join(root, "outside")

shutil.rmtree(root, ignore_errors=True)
os.makedirs(watch_dir)
os.makedirs(outside_dir)
target = os.path.join(outside_dir, "target.txt")
with open(target, "w", encoding="utf-8") as f:
    f.write("target\n")
# For the in-watched-directory target variant, the target must exist before the
# watcher starts so its own creation is not part of the observation.
inside_target = os.path.join(watch_dir, "inside-target.txt")
if SCENARIO == "symlink-inside":
    with open(inside_target, "w", encoding="utf-8") as f:
        f.write("inside target\n")

cache = os.path.join(CASE, "cache")
os.makedirs(cache, exist_ok=True)
env = dict(os.environ, DE_RUNTIME_DIR=cache)
cmd = [
    BIN, "run", "--no-prompt", f"--allow-read={CASE}",
    os.path.join(CASE, "watch.js"), watch_dir,
]
print("COMMAND:", " ".join(cmd))
proc = subprocess.Popen(
    cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env,
    cwd=CASE,
)
time.sleep(0.8)

created = []
if SCENARIO in ("regular", "both"):
    p = os.path.join(watch_dir, "regular.txt")
    with open(p, "w", encoding="utf-8") as f:
        f.write("regular\n")
    created.append(("regular", p))
    time.sleep(0.6)

if SCENARIO in ("symlink", "both"):
    p = os.path.join(watch_dir, "link-outside")
    os.symlink(target, p)
    created.append(("symlink", p))
    time.sleep(1.2)

if SCENARIO == "symlink-inside":
    p = os.path.join(watch_dir, "link-inside")
    os.symlink(inside_target, p)
    created.append(("symlink", p))
    time.sleep(1.2)

proc.terminate()
try:
    out, err = proc.communicate(timeout=5)
except subprocess.TimeoutExpired:
    proc.kill()
    out, err = proc.communicate()

events = []
for line in out.splitlines():
    try:
        obj = json.loads(line)
    except json.JSONDecodeError:
        continue
    if "kind" in obj:
        events.append(obj)

result = {
    "scenario": SCENARIO,
    "returncode": proc.returncode,
    "created": [{"kind": k, "path": p} for k, p in created],
    "event_count": len(events),
    "events": events,
    "regular_event_seen": any(
        e["kind"] in ("create", "rename", "modify")
        and any(p.endswith("regular.txt") for p in e["paths"])
        for e in events
    ),
    "symlink_event_seen": any(
        any(p.endswith(os.path.basename(created[-1][1])) for p in e["paths"])
        for e in events
    ) if any(k == "symlink" for k, _ in created) else False,
    "stdout_raw": out,
    "stderr_raw": err,
}
dest = os.path.join(ART, f"{SCENARIO}.json")
with open(dest, "w", encoding="utf-8") as f:
    json.dump(result, f, indent=2)
print(json.dumps({k: result[k] for k in (
    "scenario", "returncode", "event_count", "regular_event_seen",
    "symlink_event_seen")}, indent=2))
print(json.dumps(events, indent=2)[:4000])
