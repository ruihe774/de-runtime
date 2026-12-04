#!/usr/bin/env python3
"""Loopback close-delimited HTTP response server + de-runtime fetch client.

Modes:
  plain_abrupt  HTTP/1.1 close-delimited body, server closes TCP abruptly (FIN)
  tls_graceful  same over TLS, server sends close_notify then FIN
  tls_abrupt    same over TLS, server closes TCP without TLS close_notify
"""
import os, socket, ssl, subprocess, sys, threading, time

BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime"
HERE = os.path.dirname(os.path.abspath(__file__))
BODY = b"x" * 46
RESP = (b"HTTP/1.1 200 OK\r\nContent-Type: application/wasm\r\n\r\n" + BODY)

mode = sys.argv[1]
server_result = {}

def serve(lsock, ctx):
    try:
        conn, addr = lsock.accept()
        if ctx is not None:
            tls = ctx.wrap_socket(conn, server_side=True)
            _ = tls.recv(65536)  # consume request; avoids RST on close
            tls.sendall(RESP)
            time.sleep(0.3)
            if mode == "tls_graceful":
                raw = tls.unwrap()          # sends TLS close_notify
                raw.close()
                server_result["close"] = "tls close_notify + FIN"
            else:
                # detach() returns the fd without calling SSL_shutdown, so no
                # close_notify is sent; os.close() then sends a bare FIN.
                fd = tls.detach()
                os.close(fd)
                server_result["close"] = "bare TCP FIN, no TLS close_notify"
        else:
            _ = conn.recv(65536)  # consume request; avoids RST on close
            conn.sendall(RESP)
            time.sleep(0.3)
            conn.close()
            server_result["close"] = "bare TCP FIN (plain HTTP)"
    except Exception as e:  # noqa: BLE001
        server_result["server_error"] = repr(e)

ctx = None
if mode.startswith("tls_"):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(os.path.join(HERE, "server.pem"),
                        os.path.join(HERE, "server.key"))

lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
lsock.bind(("127.0.0.1", 0))
lsock.listen(1)
port = lsock.getsockname()[1]

t = threading.Thread(target=serve, args=(lsock, ctx), daemon=True)
t.start()

scheme = "https" if ctx is not None else "http"
env = dict(os.environ)
env["DE_RUNTIME_DIR"] = os.path.join(HERE, ".deno-" + mode)
os.makedirs(env["DE_RUNTIME_DIR"], exist_ok=True)
cmd = [BIN, "run", "--no-prompt",
       f"--allow-net=127.0.0.1:{port}",
       f"--cert={os.path.join(HERE, 'ca.pem')}",
       os.path.join(HERE, "client.js"), str(port), scheme]
print("MODE:", mode)
print("SERVER_CLOSE:", server_result.get("close", "(pending)"), flush=True)
print("$", " ".join(cmd), flush=True)
try:
    p = subprocess.run(cmd, env=env, capture_output=True, text=True,
                       timeout=20)
    code = p.returncode
    out, err = p.stdout, p.stderr
except subprocess.TimeoutExpired as e:
    code = 124
    out = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
    err = (e.stderr or b"").decode() if isinstance(e.stderr, bytes) else (e.stderr or "")
    print("CLIENT TIMEOUT after 20s", flush=True)

t.join(timeout=5)
lsock.close()
print("EXIT:", code)
print("STDOUT_BEGIN\n" + out.rstrip("\n") + "\nSTDOUT_END")
print("STDERR_BEGIN\n" + err.rstrip("\n") + "\nSTDERR_END")
print("SERVER_CLOSE:", server_result.get("close", "(none)"))
if "server_error" in server_result:
    print("SERVER_ERROR:", server_result["server_error"])
sys.exit(0)
