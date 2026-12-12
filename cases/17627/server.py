"""Loopback HTTP/1.1 server: keeps connections alive, RSTs the SECOND request on
any connection (simulating a gateway that resets a pooled connection)."""
import socket, struct, threading, time

BODY = b'{"ok":true}'

class Server:
    def __init__(self):
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen(16)
        self.port = self.sock.getsockname()[1]
        self.events = []
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._accept_loop, daemon=True)
        self.thread.start()

    def log(self, msg):
        with self.lock:
            self.events.append(msg)
            print("[server]", msg, flush=True)

    def _accept_loop(self):
        self.sock.settimeout(0.2)
        while not self.stop.is_set():
            try:
                conn, _ = self.sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            threading.Thread(target=self._handle, args=(conn,), daemon=True).start()

    def _handle(self, conn):
        conn.settimeout(10)
        buf = b""
        count = 0
        try:
            while True:
                while b"\r\n\r\n" not in buf:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    buf += chunk
                head, buf = buf.split(b"\r\n\r\n", 1)
                lines = head.split(b"\r\n")
                reqline = lines[0].decode("latin1")
                count += 1
                method, path, _ = reqline.split(" ")
                self.log(f"conn={id(conn)%10000} req#{count} {method} {path}")
                if count >= 2:
                    # Reset the reused keep-alive connection.
                    conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER,
                                    struct.pack("ii", 1, 0))
                    conn.close()
                    self.log(f"conn={id(conn)%10000} RESET on req#{count} {method} {path}")
                    return
                # Consume any request body (none for our GETs; first request only).
                clen = 0
                chunked = False
                for ln in lines[1:]:
                    if ln.lower().startswith(b"content-length:"):
                        clen = int(ln.split(b":", 1)[1].strip())
                    if ln.lower().startswith(b"transfer-encoding:") and b"chunked" in ln.lower():
                        chunked = True
                while len(buf) < clen:
                    chunk = conn.recv(4096)
                    if not chunk:
                        break
                    buf += chunk
                buf = buf[clen:]
                resp = (b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                        b"Content-Length: " + str(len(BODY)).encode() +
                        b"\r\nConnection: keep-alive\r\n\r\n" + BODY)
                conn.sendall(resp)
                if chunked:
                    # Streaming body: we answered before reading it; close instead
                    # of misparsing the remaining chunk framing as a request.
                    return
        except Exception as e:
            self.log(f"conn={id(conn)%10000} error {type(e).__name__}: {e}")
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def close(self):
        self.stop.set()
        try:
            self.sock.close()
        except OSError:
            pass
