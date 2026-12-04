#!/usr/bin/env python3
"""Minimal permission broker: line-delimited JSON over a Unix socket.

Reads each PermissionBrokerRequest, logs it, and answers "allow". It has no
notion of which worker the request belongs to (the request carries only the
process pid), exactly as the runtime's broker protocol defines.
"""
import json
import os
import socket
import sys
import threading

def main():
    sock_path = sys.argv[1]
    log_path = sys.argv[2]
    try:
        os.unlink(sock_path)
    except FileNotFoundError:
        pass
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(sock_path)
    srv.listen(8)
    with open(log_path, "w") as log:
        conn, _ = srv.accept()
        reader = conn.makefile("rb")
        while True:
            line = reader.readline()
            if not line:
                break
            try:
                req = json.loads(line)
            except json.JSONDecodeError:
                break
            log.write(line.decode("utf-8").rstrip() + "\n")
            log.flush()
            resp = json.dumps({"id": req["id"], "result": "allow"}) + "\n"
            conn.sendall(resp.encode("utf-8"))
        conn.close()

if __name__ == "__main__":
    main()
