#!/usr/bin/env python3 -I
"""Driver for issue 10989 (fetch is not retried after a 421 on a reused
connection).

A minimal loopback HTTP/1.1 keep-alive server:
  * /one always answers 200 and establishes a pooled connection.
  * /two answers 421 when it is not the first request on that connection
    (i.e. the connection was reused), 200 when it is the first.
Fetch's spec step 15 says a 421 on a non-fresh connection must be retried on
a new connection, which would show up as a fresh connection receiving /two and
answering 200.

Usage: driver.py <de-runtime binary> <case dir> <artifact dir>
"""
import json
import os
import socket
import subprocess
import sys
import threading

BIN, CASE, ART = sys.argv[1:4]
SCENARIO = sys.argv[4] if len(sys.argv) > 4 else "repro"
SCRIPT = "fetch421.js" if SCENARIO == "repro" else "fetch421_control.js"
EVENTS = []
LOCK = threading.Lock()


def handle(conn, cid):
    conn.settimeout(10)
    f = conn.makefile("rwb")
    count = 0
    try:
        while True:
            line = f.readline()
            if not line:
                break
            request_line = line.decode("latin-1").strip()
            while True:
                h = f.readline()
                if h in (b"\r\n", b"\n", b""):
                    break
            parts = request_line.split()
            if len(parts) < 2:
                break
            path = parts[1]
            count += 1
            reused_connection = count > 1
            if path.startswith("/two") and reused_connection:
                status, body = 421, b"misdirected"
            elif path.startswith("/two"):
                status, body = 200, b"two"
            else:
                status, body = 200, b"one"
            reason = {200: "OK", 421: "Misdirected Request"}[status]
            with LOCK:
                EVENTS.append({
                    "connection": cid,
                    "request_index_on_connection": count,
                    "path": path,
                    "reused_connection": reused_connection,
                    "status": status,
                })
            resp = (
                f"HTTP/1.1 {status} {reason}\r\n"
                f"Content-Length: {len(body)}\r\n"
                "Content-Type: text/plain\r\n"
                "Connection: keep-alive\r\n\r\n"
            ).encode() + body
            f.write(resp)
            f.flush()
    except (OSError, ValueError):
        pass
    finally:
        try:
            f.close()
        except OSError:
            pass
        conn.close()


def main():
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(("127.0.0.1", 0))
    listener.listen(8)
    port = listener.getsockname()[1]

    def accept_loop():
        cid = 0
        while True:
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            cid += 1
            threading.Thread(target=handle, args=(conn, cid), daemon=True).start()

    threading.Thread(target=accept_loop, daemon=True).start()

    env = dict(os.environ, DE_RUNTIME_DIR=os.path.join(CASE, "cache"))
    os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
    cmd = [
        BIN, "run", "--no-prompt", f"--allow-net=127.0.0.1:{port}",
        os.path.join(CASE, SCRIPT), f"http://127.0.0.1:{port}",
    ]
    print("COMMAND:", " ".join(cmd))
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, env=env)
    listener.close()

    print("deno exit:", proc.returncode)
    print("deno stdout:", proc.stdout.strip())
    print("deno stderr:", proc.stderr.strip())
    print(json.dumps(EVENTS, indent=2))

    result = {
        "port": port,
        "command": cmd,
        "exit_code": proc.returncode,
        "stdout": proc.stdout,
        "stderr": proc.stderr,
        "server_events": EVENTS,
        "connection_count": len({e["connection"] for e in EVENTS}),
        "two_requests_on_reused_connection": [
            e for e in EVENTS
            if e["path"].startswith("/two") and e["reused_connection"]
        ],
        "two_requests_on_fresh_connection": [
            e for e in EVENTS
            if e["path"].startswith("/two") and not e["reused_connection"]
        ],
    }
    with open(os.path.join(ART, f"result-{SCENARIO}.json"), "w", encoding="utf-8") as out:
        json.dump(result, out, indent=2)


if __name__ == "__main__":
    main()
