#!/usr/bin/env python3
"""Loopback DNS A responder + Deno.resolveDns timing probe (Linux generic path)."""
import os, socket, subprocess, sys, threading

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
HERE = os.path.dirname(os.path.abspath(__file__))

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("127.0.0.1", 0))
port = sock.getsockname()[1]
result = {"queries": 0}
stop = threading.Event()

def respond(data):
    idx = 12
    if len(data) < 12:
        return b""
    while idx < len(data) and data[idx] != 0:
        idx += 1 + data[idx]
    idx += 5  # zero label + QTYPE/QCLASS
    question = data[12:idx]
    header = data[:2] + b"\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00"
    answer = b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04\x7f\x00\x00\x01"
    return header + question + answer

def serve():
    sock.settimeout(0.5)
    while not stop.is_set():
        try:
            data, addr = sock.recvfrom(4096)
        except socket.timeout:
            continue
        result["queries"] += 1
        sock.sendto(respond(data), addr)

t = threading.Thread(target=serve, daemon=True)
t.start()
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(HERE, ".deno")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
cmd = [BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
       os.path.join(HERE, "client.js"), str(port)]
print("$", " ".join(cmd), flush=True)
try:
    p = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=15)
    code, out, err = p.returncode, p.stdout, p.stderr
except subprocess.TimeoutExpired as e:
    code = 124
    out = e.stdout.decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
    err = e.stderr.decode() if isinstance(e.stderr, bytes) else (e.stderr or "")
stop.set()
t.join(timeout=2)
sock.close()
print("EXIT:", code)
print("STDOUT_BEGIN\n" + out.rstrip("\n") + "\nSTDOUT_END")
print("STDERR_BEGIN\n" + err.rstrip("\n") + "\nSTDERR_END")
print("DNS_QUERIES:", result["queries"])
sys.exit(0)
