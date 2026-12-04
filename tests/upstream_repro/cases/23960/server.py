#!/usr/bin/env python3
"""Loopback TLS server for issue 23960.

Usage: python3 -I server.py PORT MODE (mode: abrupt|clean)

abrupt: sends an HTTP/1.0 response, then closes the TCP connection WITHOUT
        sending the TLS close_notify alert (known truncation).
clean:  sends the same response, then sends close_notify via SSLSocket.unwrap().
Handles up to 6 connections, then exits.
"""
import socket, ssl, sys, threading

port = int(sys.argv[1])
mode = sys.argv[2]
HERE = __import__("os").path.dirname(__import__("os").path.abspath(__file__))

ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(HERE + "/cert.pem", HERE + "/key.pem")

RESPONSE = b"HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\nhello"

def handle(raw):
    try:
        raw.settimeout(5)
        conn = ctx.wrap_socket(raw, server_side=True)
        buf = b""
        while b"\r\n\r\n" not in buf and len(buf) < 65536:
            chunk = conn.recv(4096)
            if not chunk:
                break
            buf += chunk
        conn.sendall(RESPONSE)
        if mode == "clean":
            conn.unwrap()  # sends close_notify
        conn.close()       # abrupt: no close_notify
    except (OSError, ssl.SSLError):
        try:
            raw.close()
        except OSError:
            pass

s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", port))
s.listen(6)
s.settimeout(20)
threads = []
for _ in range(6):
    try:
        raw, _ = s.accept()
    except socket.timeout:
        break
    t = threading.Thread(target=handle, args=(raw,), daemon=True)
    t.start()
    threads.append(t)
for t in threads:
    t.join(timeout=5)
s.close()
