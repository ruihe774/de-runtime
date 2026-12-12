import http.server, socketserver, os, sys, functools
directory = sys.argv[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass
handler = functools.partial(Quiet, directory=directory)
httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
print("READY", httpd.server_address[1], flush=True)
httpd.serve_forever()
