import socket, sys, threading, time

port = int(sys.argv[1])
nconn = int(sys.argv[2])
nlines = int(sys.argv[3])

results = []
errors = []

def worker(cid):
    try:
        s = socket.create_connection(("127.0.0.1", port), timeout=30)
        s.settimeout(60)
        payload = b"".join(b"line-%d-%d\n" % (cid, i) for i in range(nlines))
        s.sendall(payload)
        got = 0
        buf = b""
        while got < nlines:
            chunk = s.recv(65536)
            if not chunk:
                raise RuntimeError("closed after %d/%d" % (got, nlines))
            buf += chunk
            while b"\n" in buf:
                _, buf = buf.split(b"\n", 1)
                got += 1
        s.close()
        results.append(got)
    except Exception as e:
        errors.append(repr(e))

threads = [threading.Thread(target=worker, args=(i,)) for i in range(nconn)]
t0 = time.perf_counter()
for t in threads: t.start()
for t in threads: t.join()
secs = time.perf_counter() - t0
total = sum(results)
print("ECHOS_PER_SEC %.1f total %d secs %.4f errors %d %s" % (total / secs if secs else 0, total, secs, len(errors), errors[:3]))
