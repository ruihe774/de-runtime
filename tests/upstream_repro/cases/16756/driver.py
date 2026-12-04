#!/usr/bin/env python3
"""Loopback TCP server for the 16756 buffer-borrow probe."""
import os, socket, subprocess, sys, threading, time

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
HERE = os.path.dirname(os.path.abspath(__file__))

lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
lsock.bind(("127.0.0.1", 0))
lsock.listen(1)
port = lsock.getsockname()[1]
result = {}

def serve():
    conn, _ = lsock.accept()
    time.sleep(2.0)  # keep the client's send buffer full: writes stay pending
    total = 0
    z = 0
    first_z = -1
    try:
        while total < 40 * 1024 * 1024:
            chunk = conn.recv(1 << 20)
            if not chunk:
                break
            if first_z < 0:
                j = chunk.find(b"\x5a")
                if j >= 0:
                    first_z = total + j
            z += chunk.count(0x5a)
            total += len(chunk)
    finally:
        conn.close()
    result.update(total=total, z5a=z, first_z5a=first_z)

t = threading.Thread(target=serve, daemon=True)
t.start()
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(HERE, ".deno")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
cmd = [BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
       os.path.join(HERE, "client.js"), str(port)]
print("$", " ".join(cmd), flush=True)
try:
    p = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=20)
    code, out, err = p.returncode, p.stdout, p.stderr
except subprocess.TimeoutExpired as e:
    code = 124
    out = e.stdout.decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
    err = e.stderr.decode() if isinstance(e.stderr, bytes) else (e.stderr or "")
t.join(timeout=5)
lsock.close()
print("EXIT:", code)
print("STDOUT_BEGIN\n" + out.rstrip("\n") + "\nSTDOUT_END")
print("STDERR_BEGIN\n" + err.rstrip("\n") + "\nSTDERR_END")
print("SERVER:", result)
sys.exit(0)
