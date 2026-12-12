# Narrow local TCP relay: makes the client-facing socket's receive window small
# and optionally throttles client->server, emulating the MTU-1500 veth path on
# which the issue stalls (plain Linux loopback autotunes buffers into MBs).
# Trusted helper. Usage: python3 -I proxy.py <listen> <backend> <rate-B/s> [rcvbuf]
import socket, sys, threading, time, os

listen_port, backend_port, rate = map(int, sys.argv[1:4])
rcvbuf = int(sys.argv[4]) if len(sys.argv) > 4 else 16384
chunk = 4096
delay = chunk / rate if rate > 0 else 0

srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", listen_port))
srv.listen(1)
print(f"proxy: listening on {listen_port} -> {backend_port} rate={rate} rcvbuf={rcvbuf}", flush=True)
client, _ = srv.accept()
client.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)
backend = socket.create_connection(("127.0.0.1", backend_port))
backend.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4096)
print("proxy: relay established", flush=True)
stop = threading.Event()

def c2b():
    try:
        while not stop.is_set():
            data = client.recv(chunk)
            if not data:
                break
            backend.sendall(data)
            if delay:
                time.sleep(delay)
    finally:
        stop.set()
        try: backend.shutdown(socket.SHUT_WR)
        except OSError: pass

def b2c():
    try:
        while not stop.is_set():
            data = backend.recv(65536)
            if not data:
                break
            client.sendall(data)
    finally:
        stop.set()
        try: client.shutdown(socket.SHUT_WR)
        except OSError: pass

t1 = threading.Thread(target=c2b, daemon=True)
t2 = threading.Thread(target=b2c, daemon=True)
t1.start(); t2.start()
t1.join(); t2.join()
client.close(); backend.close(); srv.close()
print("proxy: done", flush=True)
