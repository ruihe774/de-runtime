#!/usr/bin/env python3 -I
"""Loopback module server for issue 20866.

Serves the site/ directory, logs the Accept header of every GET to a JSONL
file, writes the chosen port to a file. All networking is loopback-only.
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SITE = os.path.abspath(sys.argv[1])
PORT_FILE = os.path.abspath(sys.argv[2])
LOG_FILE = os.path.abspath(sys.argv[3])

TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".html": "text/html",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        with open(LOG_FILE, "a", encoding="utf-8") as log:
            log.write(json.dumps({
                "path": path,
                "accept": self.headers.get("Accept"),
                "user_agent": self.headers.get("User-Agent"),
            }) + "\n")
        rel = path.lstrip("/")
        target = os.path.normpath(os.path.join(SITE, rel))
        if not target.startswith(SITE + os.sep) or not os.path.isfile(target):
            body = b"not found"
            self.send_response(404)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        with open(target, "rb") as f:
            body = f.read()
        _, ext = os.path.splitext(target)
        self.send_response(200)
        self.send_header("Content-Type", TYPES.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
server.daemon_threads = True
with open(PORT_FILE, "w", encoding="utf-8") as f:
    f.write(str(server.server_address[1]))
server.serve_forever()
