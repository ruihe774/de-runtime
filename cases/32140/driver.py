#!/usr/bin/env python3 -I
"""Driver for issue 32140.

Starts the local Node HTTP/2-over-TLS server, runs the de-runtime fetch client
against it with a self-signed CA supplied via --cert, and records the headers
the server actually received.

Usage: driver.py <de-runtime binary> <case dir> <artifact dir> <allow|default>
"""
import json
import os
import subprocess
import sys
import threading
import time

BIN, CASE, ART, MODE = sys.argv[1:5]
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
    [NODE, os.path.join(CASE, "server.js"), CASE],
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
    print("server did not start")
    print(node.stderr.read())
    sys.exit(1)
port = port_holder["port"]

env = dict(os.environ, DE_RUNTIME_DIR=os.path.join(CASE, "cache"))
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
url = f"https://127.0.0.1:{port}/"
cmd = [
    BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
    f"--allow-read={CASE}", f"--cert={os.path.join(CASE, 'ca.pem')}",
    os.path.join(CASE, "client.js"), url, MODE,
]
print("COMMAND:", " ".join(cmd))
try:
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, env=env)
except subprocess.TimeoutExpired as e:
    proc = None
    timeout = True
else:
    timeout = False

time.sleep(0.3)
node.terminate()
try:
    node_out, node_err = node.communicate(timeout=5)
except subprocess.TimeoutExpired:
    node.kill()
    node_out, node_err = node.communicate()

with lock:
    captured = list(lines)
requests = []
for line in captured:
    try:
        obj = json.loads(line)
    except json.JSONDecodeError:
        continue
    if obj.get("event") == "request":
        requests.append(obj)

result = {
    "mode": MODE,
    "url": url,
    "command": cmd,
    "timeout": timeout,
    "exit_code": None if proc is None else proc.returncode,
    "stdout": "" if proc is None else proc.stdout,
    "stderr": "" if proc is None else proc.stderr,
    "server_lines": captured,
    "requests": requests,
    "authority": requests[0]["authority"] if requests else None,
    "host": requests[0]["host"] if requests else None,
    "conflict": bool(requests) and requests[0]["authority"] != requests[0]["host"],
    "node_stderr": node_err,
}
dest = os.path.join(ART, f"{MODE}.json")
with open(dest, "w", encoding="utf-8") as f:
    json.dump(result, f, indent=2)
print(json.dumps({k: result[k] for k in (
    "mode", "exit_code", "stdout", "stderr", "authority", "host", "conflict")}, indent=2))
print("server lines:", json.dumps(captured))
