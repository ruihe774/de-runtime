#!/usr/bin/env python3
"""Local probe for issue 36542 (network change / pooled connection).

Usage: driver.py <binary> <fetch_two.js> <mode: normal|blackhole>

Runs a bounded loopback HTTP/1.1 server that logs accepted connections and
requests, then the Deno script performs two sequential fetches to that origin.
- normal: both requests answered on the same kept-alive connection.
- blackhole: only the first request is answered; the server then stops reading
  and never answers, so a pooled-connection reuse cannot tell it is dead.
Prints JSON with server observations and the client's stdout/stderr.
"""
import json
import os
import socket
import subprocess
import sys
import threading
import time

binary, script, mode = sys.argv[1], sys.argv[2], sys.argv[3]
case_dir = os.path.dirname(os.path.abspath(__file__))
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(case_dir, "de_runtime_dir")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)

listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
listener.bind(("127.0.0.1", 0))
listener.listen(8)
port = listener.getsockname()[1]

state = {"accepts": 0, "requests": 0, "stopped_connections": 0}
lock = threading.Lock()
stop = threading.Event()

def handle(conn):
    with lock:
        state["accepts"] += 1
        n_accept = state["accepts"]
    conn.settimeout(0.5)
    buf = b""
    while not stop.is_set():
        try:
            chunk = conn.recv(4096)
        except socket.timeout:
            continue
        except OSError:
            break
        if not chunk:
            break
        buf += chunk
        while b"\r\n\r\n" in buf:
            _, buf = buf.split(b"\r\n\r\n", 1)
            with lock:
                state["requests"] += 1
                n_req = state["requests"]
            body = f"ok{n_req}"
            resp = (
                "HTTP/1.1 200 OK\r\n"
                f"Content-Length: {len(body)}\r\n"
                "Content-Type: text/plain\r\n"
                "Connection: keep-alive\r\n\r\n" + body
            )
            try:
                conn.sendall(resp.encode())
            except OSError:
                return
            if mode == "blackhole":
                # Peer answered once, then silently stops reading/answering.
                with lock:
                    state["stopped_connections"] += 1
                while not stop.is_set():
                    time.sleep(0.1)
                return
    try:
        conn.close()
    except OSError:
        pass

def accept_loop():
    listener.settimeout(0.5)
    while not stop.is_set():
        try:
            conn, _ = listener.accept()
        except socket.timeout:
            continue
        except OSError:
            return
        threading.Thread(target=handle, args=(conn,), daemon=True).start()

threading.Thread(target=accept_loop, daemon=True).start()

cmd = [binary, "run", "--no-prompt", "--allow-net=127.0.0.1", script, str(port)]
proc = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30)

stop.set()
time.sleep(0.3)
listener.close()

print(json.dumps({
    "cmd": cmd,
    "mode": mode,
    "port": port,
    "server": state,
    "deno_exit": proc.returncode,
    "deno_stdout": proc.stdout,
    "deno_stderr": proc.stderr,
}, indent=2))
