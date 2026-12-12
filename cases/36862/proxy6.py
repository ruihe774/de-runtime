# Local TLS-transparent relay. Pauses after the upgrade request so the client's
# socket fills, resumes and drains quickly, then near the end of the expected
# ciphertext switches to a small receive window so the final write is handed to
# rustls while the socket is full (the issue's condition). Local-only.
# Usage: proxy6.py <listen> <backend> <pause-ms> <threshold> <rcvbuf-pause> <total-cipher> <slow-window> <slow-rcvbuf>
import socket, sys, threading, time
listen_port, backend_port, pause_ms = map(int, sys.argv[1:4])
threshold = int(sys.argv[4]); rcvbuf_pause = int(sys.argv[5])
total = int(sys.argv[6]); slow_window = int(sys.argv[7]); slow_rcvbuf = int(sys.argv[8])
T0 = time.time()
def log(m): print(f"proxy6: t={int((time.time()-T0)*1000)}ms {m}", flush=True)
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", listen_port)); srv.listen(1); log("listening")
client, _ = srv.accept(); client.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf_pause)
backend = socket.create_connection(("127.0.0.1", backend_port)); log("relay established")
stop = threading.Event(); st = {"bytes": 0, "paused": False, "slow": False}
def c2b():
    try:
        while not stop.is_set():
            data = client.recv(65536)
            if not data: break
            backend.sendall(data); st["bytes"] += len(data)
            if not st["paused"] and st["bytes"] >= threshold:
                st["paused"] = True
                log(f"threshold crossed ({st['bytes']}); pausing {pause_ms}ms")
                time.sleep(pause_ms / 1000)
                log(f"resumed; forwarded={st['bytes']}")
            if not st["slow"] and st["bytes"] >= total - slow_window:
                st["slow"] = True
                client.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, slow_rcvbuf)
                log(f"near end ({st['bytes']}/{total}); rcvbuf={slow_rcvbuf}")
                time.sleep(0.05)
    finally:
        stop.set()
        try: backend.shutdown(socket.SHUT_WR)
        except OSError: pass
def b2c():
    try:
        while not stop.is_set():
            data = backend.recv(65536)
            if not data: break
            client.sendall(data)
    finally:
        stop.set()
        try: client.shutdown(socket.SHUT_WR)
        except OSError: pass
t1 = threading.Thread(target=c2b, daemon=True); t2 = threading.Thread(target=b2c, daemon=True)
t1.start(); t2.start(); t1.join(); t2.join()
client.close(); backend.close(); srv.close(); log("done")
