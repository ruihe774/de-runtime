#!/usr/bin/env python3
"""Local TLS/HTTP server for issue 13058.

Modes:
  close_delimited       : HTTP/1.1, no Content-Length, no Transfer-Encoding,
                          TCP/TLS connection closed WITHOUT close_notify.
  close_delimited_clean : same body framing, but sends TLS close_notify first.
  content_length        : sends Content-Length, then closes without close_notify.
  content_length_short  : declares a larger Content-Length than it sends, then
                          closes without close_notify (genuinely truncated).
  plain_close_delimited : plain HTTP (no TLS), close-delimited body.

The server handles one request per accepted connection and exits after
`count` connections (default 1).
"""
import os
import socket
import ssl
import sys

CERT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.pem")
KEY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.key")

BODY = b"hello from the local close-delimited server\n" * 20


def read_request(conn):
    data = b""
    conn.settimeout(5)
    while b"\r\n\r\n" not in data and len(data) < 65536:
        chunk = conn.recv(4096)
        if not chunk:
            break
        data += chunk
    return data


def build_response(mode):
    if mode == "content_length":
        head = (
            b"HTTP/1.1 200 OK\r\n"
            b"Content-Type: text/plain\r\n"
            b"Content-Length: %d\r\n"
            b"Connection: close\r\n\r\n" % len(BODY)
        )
        return head + BODY
    if mode == "content_length_short":
        declared = len(BODY) + 4096
        head = (
            b"HTTP/1.1 200 OK\r\n"
            b"Content-Type: text/plain\r\n"
            b"Content-Length: %d\r\n"
            b"Connection: close\r\n\r\n" % declared
        )
        return head + BODY
    # close-delimited
    head = (
        b"HTTP/1.1 200 OK\r\n"
        b"Content-Type: text/plain\r\n"
        b"Connection: close\r\n\r\n"
    )
    return head + BODY


def serve_tls(port, mode, count):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(CERT, KEY)
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", port))
    srv.listen(8)
    print("listening", srv.getsockname()[1], flush=True)
    for _ in range(count):
        conn, _addr = srv.accept()
        try:
            ss = ctx.wrap_socket(conn, server_side=True)
        except Exception as e:  # noqa: BLE001
            print("tls handshake failed:", e, flush=True)
            conn.close()
            continue
        try:
            read_request(ss)
            ss.sendall(build_response(mode))
            if mode == "close_delimited_clean":
                try:
                    ss = ss.unwrap()  # sends close_notify, waits for peer's
                except Exception as e:  # noqa: BLE001
                    print("unwrap:", e, flush=True)
                    ss.close()
                else:
                    ss.close()
            else:
                # Close the TCP connection without sending TLS close_notify.
                fd = ss.detach()
                os.close(fd)
        except Exception as e:  # noqa: BLE001
            print("connection error:", e, flush=True)
            try:
                ss.close()
            except Exception:
                pass
    srv.close()


def serve_plain(port, count):
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", port))
    srv.listen(8)
    print("listening", srv.getsockname()[1], flush=True)
    for _ in range(count):
        conn, _addr = srv.accept()
        try:
            read_request(conn)
            conn.sendall(build_response("close_delimited"))
        finally:
            conn.close()
    srv.close()


def main():
    mode = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    if mode == "plain_close_delimited":
        serve_plain(port, count)
    else:
        serve_tls(port, mode, count)


if __name__ == "__main__":
    main()
