import http.server, socketserver, sys
WASM = bytes([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,10,1,6,97,110,115,119,101,114,0,0,10,6,1,4,0,65,42,11])
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/a":
            self.send_response(302); self.send_header("Location", "/mod.wasm"); self.end_headers()
        elif self.path == "/mod.wasm":
            self.send_response(200); self.send_header("Content-Type", "application/wasm"); self.send_header("Content-Length", str(len(WASM))); self.end_headers(); self.wfile.write(WASM)
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, fmt, *a):
        sys.stderr.write("REQ %s\n" % (fmt % a)); sys.stderr.flush()
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H) as s:
    s.serve_forever()
