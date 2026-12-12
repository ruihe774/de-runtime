#!/usr/bin/env python3
"""Raw WebSocket clients for issue 27924 (no third-party client needed).

Usage: ws_clients.py <binary> <server.js> <mode: silent|compliant>
- silent: handshake, read the server's close frame, never answer (like websocat
  ignoring the close); observe server state for ~5s.
- compliant: handshake, read the server's close frame and echo a masked close
  frame back; the server should then emit its close event.

Prints a JSON object with the server's stdout, the observed state at the end of
the silent window, and process exit codes.
"""
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import time

binary, server_js, mode = sys.argv[1], sys.argv[2], sys.argv[3]
case_dir = os.path.dirname(os.path.abspath(__file__))
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(case_dir, "de_runtime_dir")
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)

cmd = [binary, "run", "--no-prompt", "--allow-net=127.0.0.1", server_js]
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                        text=True, env=env, start_new_session=True)

def read_until_port(timeout=10):
    deadline = time.time() + timeout
    lines = []
    while time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            break
        lines.append(line.rstrip("\n"))
        if line.startswith("PORT "):
            return int(line.split()[1]), lines
    return None, lines

def handshake(port):
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    key = base64.b64encode(os.urandom(16)).decode()
    req = (
        "GET / HTTP/1.1\r\n"
        f"Host: 127.0.0.1:{port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    s.sendall(req.encode())
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = s.recv(4096)
        if not chunk:
            raise RuntimeError(f"connection closed during handshake: {data!r}")
        data += chunk
    head, rest = data.split(b"\r\n\r\n", 1)
    status = head.split(b"\r\n", 1)[0].decode("latin1")
    if "101" not in status:
        raise RuntimeError(f"handshake failed: {status}")
    return s, bytearray(rest)

def recv_exact(s, n, pending):
    while len(pending) < n:
        chunk = s.recv(4096)
        if not chunk:
            raise EOFError("socket closed")
        pending += chunk
    out, pending[:] = pending[:n], pending[n:]
    return out, pending

def read_frame(s, pending):
    hdr, pending = recv_exact(s, 2, pending)
    fin = (hdr[0] >> 7) & 1
    opcode = hdr[0] & 0x0F
    masked = (hdr[1] >> 7) & 1
    ln = hdr[1] & 0x7F
    if ln == 126:
        b, pending = recv_exact(s, 2, pending)
        (ln,) = struct.unpack("!H", b)
    elif ln == 127:
        b, pending = recv_exact(s, 8, pending)
        (ln,) = struct.unpack("!Q", b)
    if masked:
        mask, pending = recv_exact(s, 4, pending)
    payload, pending = recv_exact(s, ln, pending)
    if masked:
        payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
    return {"fin": fin, "opcode": opcode, "payload": payload}, pending

def send_close(s, code=1000):
    payload = struct.pack("!H", code)
    mask = os.urandom(4)
    masked = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
    s.sendall(bytes([0x88, 0x80 | len(payload)]) + mask + masked)

port, startup = read_until_port()
result = {"cmd": cmd, "mode": mode, "port": port, "server_startup": startup,
          "client": {}, "server_stdout": [], "server_exit": None, "error": None}
if port is None:
    result["error"] = "server did not report a port"
    proc.kill()
    out, err = proc.communicate(timeout=5)
    result["server_stdout"] = startup + out.splitlines()
    result["server_stderr"] = err
    print(json.dumps(result, indent=2))
    sys.exit(0)

sock = None
try:
    sock, pending = handshake(port)
    result["client"]["handshake"] = "101 Switching Protocols"
    # Read frames until the server's close frame arrives, bounded.
    sock.settimeout(3)
    close_frame = None
    frames = []
    try:
        while True:
            frame, pending = read_frame(sock, pending)
            frames.append({"opcode": frame["opcode"], "len": len(frame["payload"])})
            if frame["opcode"] == 8:
                close_frame = frame
                break
    except (socket.timeout, EOFError) as exc:
        result["client"]["frame_read_error"] = type(exc).__name__
    result["client"]["frames_seen"] = frames
    result["client"]["server_close_frame_received"] = close_frame is not None
    result["client"]["server_close_payload_hex"] = (
        close_frame["payload"].hex() if close_frame else None
    )

    if mode == "compliant" and close_frame is not None:
        send_close(sock, 1000)
        result["client"]["sent_close_reply"] = True
        sock.settimeout(3)
        try:
            after, pending = read_frame(sock, pending)
            result["client"]["post_reply_frame"] = {
                "opcode": after["opcode"], "len": len(after["payload"])
            }
        except (socket.timeout, EOFError) as exc:
            result["client"]["post_reply_read"] = type(exc).__name__

    # Observation window: keep the client silent (silent mode) and collect
    # server output. Bounded so the whole run stays short.
    window = 5.0 if mode == "silent" else 2.5
    deadline = time.time() + window
    import select
    while time.time() < deadline:
        r, _, _ = select.select([proc.stdout], [], [], 0.2)
        if r:
            line = proc.stdout.readline()
            if line:
                result["server_stdout"].append(line.rstrip("\n"))
    result["client"]["silent_observation_seconds"] = round(window, 1)
finally:
    if sock is not None:
        sock.close()
    try:
        out, err = proc.communicate(timeout=8)
    except subprocess.TimeoutExpired:
        proc.kill()
        out, err = proc.communicate()
        result["error"] = "server did not exit in time"
    result["server_stdout"] += out.splitlines()
    result["server_stderr"] = err
    result["server_exit"] = proc.returncode

print(json.dumps(result, indent=2))
