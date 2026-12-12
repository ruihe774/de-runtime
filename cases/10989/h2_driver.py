#!/usr/bin/env python3 -I
"""HTTP/2 variant of the issue 10989 driver: local TLS h2 server, same
reused-connection 421 scenario. Usage: h2_driver.py <bin> <case> <artifact>
"""
import json
import os
import subprocess
import sys
import threading
import time

BIN, CASE, ART = sys.argv[1:4]
SCENARIO = sys.argv[4] if len(sys.argv) > 4 else "repro"
SCRIPT = "fetch421_h2.js" if SCENARIO == "repro" else "fetch421_h2_control.js"
NODE = "/usr/bin/node"
lines = []
lock = threading.Lock()
port_holder = {}


def pump(proc):
    for line in proc.stdout:
        line = line.rstrip("\n")
        with lock:
            lines.append(line)
        if line.startswith("PORT "):
            port_holder["port"] = int(line.split()[1])


node = subprocess.Popen(
    [NODE, os.path.join(CASE, "server_h2.js"), CASE],
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=CASE,
)
threading.Thread(target=pump, args=(node,), daemon=True).start()
for _ in range(100):
    if "port" in port_holder:
        break
    time.sleep(0.05)
if "port" not in port_holder:
    node.terminate()
    node.wait(timeout=5)
    print("server did not start:", node.stderr.read())
    sys.exit(1)
port = port_holder["port"]

env = dict(os.environ, DE_RUNTIME_DIR=os.path.join(CASE, "cache-h2"))
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
url = f"https://127.0.0.1:{port}/"
cmd = [
    BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
    f"--allow-read={CASE}", f"--cert={os.path.join(CASE, 'ca.pem')}",
    os.path.join(CASE, "fetch421_h2.js"), url,
] if SCENARIO == "repro" else [
    BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
    f"--allow-read={CASE}", f"--cert={os.path.join(CASE, 'ca.pem')}",
    os.path.join(CASE, SCRIPT), url,
]
print("COMMAND:", " ".join(cmd))
proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, env=env)
time.sleep(0.3)
node.terminate()
try:
    _, node_err = node.communicate(timeout=5)
except subprocess.TimeoutExpired:
    node.kill()
    _, node_err = node.communicate()

with lock:
    captured = list(lines)
events = []
for line in captured:
    try:
        events.append(json.loads(line))
    except json.JSONDecodeError:
        pass
sessions = [e for e in events if e.get("event") == "session"]
requests = [e for e in events if e.get("event") == "request"]
result = {
    "url": url,
    "command": cmd,
    "exit_code": proc.returncode,
    "stdout": proc.stdout,
    "stderr": proc.stderr,
    "server_lines": captured,
    "session_count": len(sessions),
    "requests": requests,
    "node_stderr": node_err,
}
with open(os.path.join(ART, f"result-h2-{SCENARIO}.json"), "w", encoding="utf-8") as f:
    json.dump(result, f, indent=2)
print(json.dumps({k: result[k] for k in (
    "exit_code", "stdout", "stderr", "session_count")}, indent=2))
print(json.dumps(requests, indent=2))
