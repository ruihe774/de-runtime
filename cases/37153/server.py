import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")
    def log_message(self, *a):
        pass
port = int(sys.argv[1])
class S(socketserver.TCPServer):
    allow_reuse_address = True
s = S(("127.0.0.1", port), H)
s.handle_request()
