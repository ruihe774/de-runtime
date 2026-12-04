// Local HTTP/2 (TLS) variant of the issue 10989 server: /one is the first
// stream on a session (fresh), /two is answered 421 when it is not the first
// stream on that session, i.e. when the connection was reused.
// allowHTTP1 is false, so this is real h2.
const http2 = require("node:http2");
const fs = require("node:fs");
const path = require("node:path");

const dir = process.argv[2];
const server = http2.createSecureServer({
  key: fs.readFileSync(path.join(dir, "server.key")),
  cert: fs.readFileSync(path.join(dir, "server.pem")),
  allowHTTP1: false,
});

let sessionCount = 0;
server.on("session", (session) => {
  sessionCount += 1;
  const sid = sessionCount;
  let streamIndex = 0;
  console.log(JSON.stringify({ event: "session", session: sid }));
  session.on("stream", (stream, headers) => {
    streamIndex += 1;
    const requestPath = headers[":path"] ?? "";
    const reused = streamIndex > 1;
    let status = 200;
    let body = "";
    if (requestPath.startsWith("/one")) {
      body = "one";
    } else if (requestPath.startsWith("/two")) {
      if (reused) {
        status = 421;
        body = "misdirected";
      } else {
        body = "two";
      }
    }
    console.log(JSON.stringify({
      event: "request",
      session: sid,
      stream_index: streamIndex,
      path: requestPath,
      reused_connection: reused,
      status,
    }));
    stream.respond({ ":status": status, "content-type": "text/plain" });
    stream.end(body);
  });
});

server.on("error", (err) => {
  console.log(JSON.stringify({ event: "error", message: err.message }));
});

server.listen(0, "127.0.0.1", () => {
  console.log(`PORT ${server.address().port}`);
});
