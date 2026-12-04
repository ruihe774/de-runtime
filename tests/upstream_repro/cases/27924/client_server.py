#!/usr/bin/env python3
"""Raw WebSocket server for the client-role variant of issue 27924.

Usage: client_server.py <binary> <client_close.js> <mode: silent|compliant>
- silent: complete the upgrade, then read and discard everything, never
  answering the client's close frame.
- compliant: answer the client's close frame with a close frame.
Prints JSON with the client's output and the server's observations.
"""
import base64
import hashlib
import json
import os
import socket
import subprocess
import sys
import threading

GUID = "258EAFA5-E914-47A5-95CA-C5AB0DC85B11"
binary, script, mode = sys.argv[1], sys.argv[2], sys.argv[3]
case_dir = os.path.dirname(os.path.abspath(__file__))
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(case_dir, "de_runtime_dir")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)

listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
listener.bind(("127.0.0.1", 0))
listener.listen(4)
port = listener.getsockname()[1]
state = {"connections": 0, "close_frames_received": 0}
stop = threading.Event()

def read_until(conn, marker, buf):
    while marker not in buf:
        chunk = conn.recv(4096)
        if not chunk:
            raise ConnectionError("closed")
        buf += chunk
    head, _, rest = buf.partition(marker)
    return head, rest

def recv_frame(conn, buf):
    while len(buf) < 2:
        buf += conn.recv(4096)
    b0, b1 = buf[0], buf[1]
    opcode = b0 & 0x0F
    masked = (b1 >> 7) & 1
    ln = b1 & 0x7F
    idx = 2
    if ln == 126:
        while len(buf) < idx + 2:
            buf += conn.recv(4096)
        ln = int.from_bytes(buf[idx:idx + 2], "big")
        idx += 2
    elif ln == 127:
        while len(buf) < idx + 8:
            buf += conn.recv(4096)
        ln = int.from_bytes(buf[idx:idx + 8], "big")
        idx += 8
    mask = b""
    if masked:
        while len(buf) < idx + 4:
            buf += conn.recv(4096)
        mask = buf[idx:idx + 4]
        idx += 4
    while len(buf) < idx + ln:
        buf += conn.recv(4096)
    payload = buf[idx:idx + ln]
    buf = buf[idx + ln:]
    if masked:
        payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
    return opcode, payload, buf

def serve_one(conn):
    try:
        head, buf = read_until(conn, b"\r\n\r\n", b"")
        key = ""
        for line in head.split(b"\r\n")[1:]:
            if line.lower().startswith(b"sec-websocket-key:"):
                key = line.split(b":", 1)[1].strip().decode()
        accept = base64.b64encode(
            hashlib.sha1((key + GUID).encode()).digest()
        ).decode()
        conn.sendall((
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode())
        while not stop.is_set():
            opcode, payload, buf = recv_frame(conn, buf)
            if opcode == 8:
                state["close_frames_received"] += 1
                if mode == "compliant":
                    conn.sendall(b"\x88\x00")  # unmasked close, empty payload
                # silent mode: deliberately never answer
            # Discard any other frames (no application data in this test).
    except (ConnectionError, OSError):
        pass
    finally:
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
        state["connections"] += 1
        threading.Thread(target=serve_one, args=(conn,), daemon=True).start()

threading.Thread(target=accept_loop, daemon=True).start()

cmd = [binary, "run", "--no-prompt", "--allow-net=127.0.0.1", script, str(port)]
proc = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30)
stop.set()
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
