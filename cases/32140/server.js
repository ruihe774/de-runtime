// Minimal local HTTP/2 (TLS, ALPN h2) server for issue 32140.
// It records the request pseudo-headers so the driver can check whether
// :authority and host disagree. Local loopback only.
const http2 = require("node:http2");
const fs = require("node:fs");
const path = require("node:path");

const dir = process.argv[2];
const server = http2.createSecureServer({
  key: fs.readFileSync(path.join(dir, "server.key")),
  cert: fs.readFileSync(path.join(dir, "server.pem")),
  allowHTTP1: false,
});

server.on("session", () => {
  console.log(JSON.stringify({ event: "session" }));
});

server.on("stream", (stream, headers) => {
  console.log(JSON.stringify({
    event: "request",
    authority: headers[":authority"] ?? null,
    host: headers["host"] ?? null,
    scheme: headers[":scheme"] ?? null,
    request_path: headers[":path"] ?? null,
    version: headers["user-agent"] ? "has-user-agent" : "no-user-agent",
  }));
  stream.respond({ ":status": 200, "content-type": "text/plain" });
  stream.end("ok");
});

server.on("error", (err) => {
  console.log(JSON.stringify({ event: "error", message: err.message }));
});

server.listen(0, "127.0.0.1", () => {
  console.log(`PORT ${server.address().port}`);
});
