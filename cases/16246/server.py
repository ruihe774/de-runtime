#!/usr/bin/env python3
"""Loopback HTTP/1.1 server with a deliberate body truncation mode.

Usage: python3 -I server.py PORT MODE
MODES:
  truncated  - Content-Length: 1000, sends 3 bytes, closes the connection
  complete   - Content-Length: 3, sends 3 bytes, closes the connection
Handles up to 8 sequential connections, then exits.
"""
import socket, sys, threading

port = int(sys.argv[1])
mode = sys.argv[2]

def handle(conn):
    try:
        conn.settimeout(5)
        buf = b""
        while b"\r\n\r\n" not in buf and len(buf) < 65536:
            chunk = conn.recv(4096)
            if not chunk:
                return
            buf += chunk
        if mode == "truncated":
            body = b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 1000\r\nConnection: close\r\n\r\nabc"
        else:
            body = b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc"
        conn.sendall(body)
    except OSError:
        pass
    finally:
        try:
            conn.close()  # close without completing the declared body
        except OSError:
            pass

s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", port))
s.listen(8)
s.settimeout(15)
threads = []
for _ in range(8):
    try:
        conn, _addr = s.accept()
    except socket.timeout:
        break
    t = threading.Thread(target=handle, args=(conn,), daemon=True)
    t.start()
    threads.append(t)
for t in threads:
    t.join(timeout=5)
s.close()
