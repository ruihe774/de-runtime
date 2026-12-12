// Local HTTP/2 (TLS + ALPN h2) server for issue 21749.
// Serves a fixed-size chunked response on every stream and reports how many
// TCP/TLS sessions (h2 connections) the client opened.
const http2 = require("http2");
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const port = Number(process.argv[2] || 0);
const bodySize = Number(process.argv[3] || 131072);

const server = http2.createSecureServer({
  key: fs.readFileSync(path.join(dir, "server.key")),
  cert: fs.readFileSync(path.join(dir, "server.pem")),
});

let sessions = 0;
let streams = 0;
server.on("session", (session) => {
  sessions++;
  console.error(`SESSION_OPEN total=${sessions}`);
  session.on("close", () => console.error(`SESSION_CLOSE total=${sessions}`));
  session.on("error", (e) => console.error(`SESSION_ERROR ${e.message}`));
});

server.on("stream", (stream, headers) => {
  streams++;
  const body = Buffer.alloc(bodySize, 0x61);
  stream.respond({
    ":status": 200,
    "content-type": "application/octet-stream",
    "content-length": String(body.length),
  }, { waitForTrailers: false });
  stream.end(body);
  stream.on("error", (e) => console.error(`STREAM_ERROR ${e.message}`));
});

server.on("error", (e) => console.error(`SERVER_ERROR ${e.message}`));
server.listen(port, "127.0.0.1", () => {
  console.log(`listening ${server.address().port} bodySize=${bodySize}`);
});

process.on("SIGTERM", () => {
  console.error(`SHUTDOWN sessions=${sessions} streams=${streams}`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 200).unref();
});
