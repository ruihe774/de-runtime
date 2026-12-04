#!/usr/bin/env python3 -I
"""Loopback HTTP server for issue 27893.

Each request path selects how the response body ends:
  /reset     - one partial chunk, then an RST (SO_LINGER 0)
  /fin       - one partial chunk, then a normal FIN close (no last chunk)
  /blackhole - one partial chunk, then the socket stays open and silent
All networking is loopback-only. Only a single small chunk is sent.
"""
import socket
import struct
import sys
import threading
import time

PORT_FILE = sys.argv[1]
CHUNK = b"a" * 100
HEAD = (
    b"HTTP/1.1 200 OK\r\n"
    b"Content-Type: text/plain\r\n"
    b"Transfer-Encoding: chunked\r\n"
    b"\r\n"
)
BODY = b"100\r\n" + CHUNK + b"\r\n"  # partial chunked body, no terminator


def handle(conn):
    try:
        conn.settimeout(2)
        data = b""
        while b"\r\n\r\n" not in data and len(data) < 65536:
            part = conn.recv(4096)
            if not part:
                return
            data += part
        path = data.split(b" ", 2)[1].decode("latin-1")
        conn.sendall(HEAD + BODY)
        if path.startswith("/reset"):
            # RST instead of FIN.
            conn.setsockopt(
                socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0)
            )
            conn.close()
        elif path.startswith("/fin"):
            conn.close()
        elif path.startswith("/blackhole"):
            time.sleep(3600)
        else:
            conn.close()
    except Exception:
        try:
            conn.close()
        except Exception:
            pass


srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 0))
srv.listen(16)
with open(PORT_FILE, "w", encoding="utf-8") as f:
    f.write(str(srv.getsockname()[1]))

while True:
    c, _ = srv.accept()
    threading.Thread(target=handle, args=(c,), daemon=True).start()
