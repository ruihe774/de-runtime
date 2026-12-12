#!/usr/bin/env python3
"""Loopback HTTP server: 302 with a raw UTF-8 Location header.

Canonical target is the percent-encoded form of the same path, which browsers
request after decoding the UTF-8 Location value. Any other path gets the same
302 again, emulating a server that redirects to its canonical URL.
"""
import socket
import sys
import threading

RAW_LOCATION = "/doctor/دکتر/dr-14917/".encode("utf-8")
CANONICAL = "/doctor/%D8%AF%DA%A9%D8%AA%D8%B1/dr-14917/"

def handle(conn, log):
    buf = b""
    try:
        while True:
            while b"\r\n\r\n" not in buf:
                chunk = conn.recv(4096)
                if not chunk:
                    return
                buf += chunk
            head, buf = buf.split(b"\r\n\r\n", 1)
            line = head.split(b"\r\n", 1)[0].decode("latin-1")
            parts = line.split(" ")
            if len(parts) < 2:
                return
            path = parts[1]
            log.write(path + "\n")
            log.flush()
            if path == CANONICAL:
                body = b"canonical reached\n"
                conn.sendall(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n"
                    b"Content-Length: " + str(len(body)).encode() + b"\r\n"
                    b"Connection: keep-alive\r\n\r\n" + body
                )
            elif path == "/control":
                conn.sendall(
                    b"HTTP/1.1 302 Found\r\nLocation: "
                    + CANONICAL.encode("ascii") + b"\r\n"
                    b"Content-Length: 0\r\nConnection: keep-alive\r\n\r\n"
                )
            else:
                conn.sendall(
                    b"HTTP/1.1 302 Found\r\nLocation: " + RAW_LOCATION + b"\r\n"
                    b"Content-Length: 0\r\nConnection: keep-alive\r\n\r\n"
                )
    except OSError:
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass

def main():
    port_file = sys.argv[1]
    log_path = sys.argv[2]
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    srv.listen(16)
    port = srv.getsockname()[1]
    with open(port_file, "w") as f:
        f.write(str(port))
    with open(log_path, "w") as log:
        while True:
            conn, _ = srv.accept()
            threading.Thread(target=handle, args=(conn, log), daemon=True).start()

if __name__ == "__main__":
    main()
