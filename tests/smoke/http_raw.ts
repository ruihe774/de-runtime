/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Raw HTTP/1.x exercises for `Deno.serve` (the fork's Rust H1 path).
//
// The requests are written as raw bytes over 127.0.0.1 so the test controls
// request line/headers framing (methods, HTTP/1.0, pipelining, malformed
// heads, 100-continue). Responses are parsed just enough to assert on status,
// headers and body, including chunked framing.
import { assert, assertEquals } from "./assert.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type ParsedResponse = {
  version: string;
  status: number;
  reason: string;
  headers: Map<string, string>;
  body: Uint8Array;
  bodyText: string;
};

class ConnReader {
  #conn: Deno.Conn;
  #buf = new Uint8Array(0);
  #eof = false;

  constructor(conn: Deno.Conn) {
    this.#conn = conn;
  }

  write(data: string | Uint8Array): Promise<number> {
    return this.#conn.write(
      typeof data === "string" ? encoder.encode(data) : data,
    );
  }

  async #fill(): Promise<boolean> {
    if (this.#eof) return false;
    const chunk = new Uint8Array(16 * 1024);
    const n = await this.#conn.read(chunk);
    if (n === null) {
      this.#eof = true;
      return false;
    }
    const next = new Uint8Array(this.#buf.length + n);
    next.set(this.#buf);
    next.set(chunk.subarray(0, n), this.#buf.length);
    this.#buf = next;
    return true;
  }

  async #ensure(n: number): Promise<boolean> {
    while (this.#buf.length < n) {
      if (!(await this.#fill())) return false;
    }
    return true;
  }

  async #readExact(n: number): Promise<Uint8Array> {
    assert(await this.#ensure(n), `unexpected EOF reading ${n} bytes`);
    const out = this.#buf.slice(0, n);
    this.#buf = this.#buf.slice(n);
    return out;
  }

  async #readLine(): Promise<string> {
    for (;;) {
      const idx = indexOf(this.#buf, "\r\n");
      if (idx >= 0) {
        const line = decoder.decode(this.#buf.slice(0, idx));
        this.#buf = this.#buf.slice(idx + 2);
        return line;
      }
      assert(await this.#fill(), "unexpected EOF reading line");
    }
  }

  async readResponse(method = "GET"): Promise<ParsedResponse> {
    // Read until the end of the head.
    let headEnd = -1;
    while (headEnd < 0) {
      headEnd = indexOf(this.#buf, "\r\n\r\n");
      if (headEnd < 0) assert(await this.#fill(), "unexpected EOF in head");
    }
    const head = decoder.decode(this.#buf.slice(0, headEnd));
    this.#buf = this.#buf.slice(headEnd + 4);

    const lines = head.split("\r\n");
    const match = /^(HTTP\/\d\.\d) (\d{3})(?: (.*))?$/.exec(lines[0]);
    assert(match, `bad status line: ${lines[0]}`);
    const headers = new Map<string, string>();
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(":");
      assert(colon > 0, `bad header line: ${line}`);
      headers.set(
        line.slice(0, colon).toLowerCase(),
        line.slice(colon + 1).trim(),
      );
    }

    const status = Number(match[2]);
    // Interim and bodyless responses carry no payload; HEAD never does.
    const noBody =
      method === "HEAD" || status < 200 || status === 204 || status === 304;

    let body: Uint8Array;
    if (noBody) {
      body = new Uint8Array(0);
    } else if (
      headers.get("transfer-encoding")?.toLowerCase().includes("chunked")
    ) {
      const parts: Uint8Array[] = [];
      for (;;) {
        const sizeLine = await this.#readLine();
        const size = parseInt(sizeLine.split(";")[0], 16);
        assert(!Number.isNaN(size), `bad chunk size: ${sizeLine}`);
        if (size === 0) {
          // Consume trailers up to the blank line.
          for (;;) {
            const trailer = await this.#readLine();
            if (trailer === "") break;
          }
          break;
        }
        parts.push(await this.#readExact(size));
        assertEquals(await this.#readLine(), "");
      }
      const total = parts.reduce((n, p) => n + p.length, 0);
      body = new Uint8Array(total);
      let off = 0;
      for (const part of parts) {
        body.set(part, off);
        off += part.length;
      }
    } else if (headers.has("content-length")) {
      const len = Number(headers.get("content-length"));
      body = await this.#readExact(len);
    } else {
      // Read to EOF.
      const parts = [this.#buf];
      this.#buf = new Uint8Array(0);
      while (await this.#fill()) {
        parts.push(this.#buf);
        this.#buf = new Uint8Array(0);
      }
      const total = parts.reduce((n, p) => n + p.length, 0);
      body = new Uint8Array(total);
      let off = 0;
      for (const part of parts) {
        body.set(part, off);
        off += part.length;
      }
    }

    return {
      version: match[1],
      status: Number(match[2]),
      reason: match[3] ?? "",
      headers,
      body,
      bodyText: decoder.decode(body),
    };
  }

  close() {
    try {
      this.#conn.close();
    } catch (_) {
      // already closed
    }
  }
}

function indexOf(haystack: Uint8Array, needle: string): number {
  const n = encoder.encode(needle);
  outer: for (let i = 0; i + n.length <= haystack.length; i++) {
    for (let j = 0; j < n.length; j++) {
      if (haystack[i + j] !== n[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function connect(port: number): Promise<ConnReader> {
  const conn = await Deno.connect({ hostname: "127.0.0.1", port });
  return new ConnReader(conn);
}

async function rawRequest(
  port: number,
  request: string,
  method = "GET",
): Promise<ParsedResponse> {
  const reader = await connect(port);
  try {
    await reader.write(request);
  } catch (_) {
    // write may fail if the server already rejected the connection
  }
  const response = await reader.readResponse(method);
  reader.close();
  return response;
}

async function rawRequestWithBody(
  port: number,
  request: string,
): Promise<ParsedResponse> {
  const reader = await connect(port);
  await reader.write(request);
  const response = await reader.readResponse();
  reader.close();
  return response;
}

function serve(
  handler: (
    req: Request,
    info: Deno.ServeHandlerInfo,
  ) => Response | Promise<Response>,
  options: Partial<Deno.ServeTcpOptions> = {},
): Promise<Deno.HttpServer & { port: number }> {
  let resolvePort!: (port: number) => void;
  const portPromise = new Promise<number>((r) => (resolvePort = r));
  const server = Deno.serve(
    {
      hostname: "127.0.0.1",
      port: 0,
      onListen({ port }) {
        resolvePort(port);
      },
      ...options,
    },
    handler,
  );
  return portPromise.then(
    (port) =>
      Object.assign(server, { port }) as Deno.HttpServer & { port: number },
  );
}

function serveZeroArg(
  handler: () => Response,
): Promise<Deno.HttpServer & { port: number }> {
  let resolvePort!: (port: number) => void;
  const portPromise = new Promise<number>((r) => (resolvePort = r));
  const server = Deno.serve(
    {
      hostname: "127.0.0.1",
      port: 0,
      onListen({ port }) {
        resolvePort(port);
      },
    },
    handler as () => Response,
  );
  return portPromise.then(
    (port) =>
      Object.assign(server, { port }) as Deno.HttpServer & { port: number },
  );
}

// ---------------------------------------------------------------------------
// A regular (argument-taking) handler: exercises the raw request/response
// paths, including request bodies, methods, headers and compression.
// ---------------------------------------------------------------------------
const bigText = "0123456789".repeat(40); // 400 bytes, above the 64-byte floor

const server = await serve(
  async (req) => {
    const url = new URL(req.url);
    switch (url.pathname) {
      case "/echo":
        return new Response(await req.text());
      case "/echo-bytes":
        return new Response(await req.bytes());
      case "/method":
        return new Response(req.method);
      case "/headers":
        return new Response(
          JSON.stringify({
            authorization: req.headers.get("authorization"),
            cookie: req.headers.get("cookie"),
            acceptEncoding: req.headers.get("accept-encoding"),
            host: req.headers.get("host"),
          }),
          // Keep the probe response readable: no transparent compression.
          { headers: { "cache-control": "no-transform" } },
        );
      case "/query":
        return new Response(url.search);
      case "/stream": {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode("first-"));
            controller.enqueue(encoder.encode("second"));
            controller.close();
          },
        });
        return new Response(stream);
      }
      case "/status": {
        const status = Number(url.searchParams.get("code"));
        const body = status === 204 || status === 304 ? null : "status-body";
        return new Response(body, { status });
      }
      case "/trailers": {
        return new Response("trailing", {
          headers: { trailer: "x-checksum", "x-custom": "1" },
        });
      }
      case "/no-transform":
        return new Response(bigText, {
          headers: { "cache-control": "no-transform" },
        });
      case "/big-flat":
        // Larger than the per-connection write scratch buffer.
        return new Response("q".repeat(200_000));
      case "/big-bytes":
        return new Response(new Uint8Array(200_000).fill(65));
      case "/big-stream": {
        let sent = 0;
        const stream = new ReadableStream({
          pull(controller) {
            if (sent < 200) {
              controller.enqueue(new Uint8Array(1024).fill(97));
              sent++;
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream);
      }
      default:
        return new Response(bigText);
    }
  },
  { automaticCompression: true },
);

// Plain GET.
{
  const res = await rawRequest(
    server.port,
    "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.status, 200);
  assertEquals(res.bodyText, bigText);
  assertEquals(res.headers.get("connection"), "close");
  assert(res.headers.get("date"), "date header present");
}

// HEAD response carries Content-Length but no body.
{
  const res = await rawRequest(
    server.port,
    "HEAD / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
    "HEAD",
  );
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-length"), String(bigText.length));
  assertEquals(res.body.length, 0);
}

// Content-Length and chunked request bodies.
{
  const res = await rawRequestWithBody(
    server.port,
    "POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello",
  );
  assertEquals(res.bodyText, "hello");
}
{
  const res = await rawRequestWithBody(
    server.port,
    "POST /echo HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" +
      "5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n",
  );
  assertEquals(res.bodyText, "hello world");
}
{
  const bytes = new Uint8Array(256);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i;
  const head = `POST /echo-bytes HTTP/1.1\r\nHost: x\r\nContent-Length: ${bytes.length}\r\nConnection: close\r\n\r\n`;
  const reader = await connect(server.port);
  const out = new Uint8Array(head.length + bytes.length);
  out.set(encoder.encode(head));
  out.set(bytes, head.length);
  await reader.write(out);
  const res = await reader.readResponse();
  assertEquals(Array.from(res.body), Array.from(bytes));
  reader.close();
}

// A body that cannot be prebuffered is streamed from the connection.
{
  const body = "z".repeat(200 * 1024);
  const res = await rawRequestWithBody(
    server.port,
    `POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n` +
      body,
  );
  assertEquals(res.body.length, body.length);
  assertEquals(res.bodyText.slice(0, 4), "zzzz");
}

// Methods (including an unknown one).
for (const method of [
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "OPTIONS",
  "TRACE",
  "PATCH",
  "PROPFIND",
]) {
  const res = await rawRequest(
    server.port,
    `${method} /method HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
  );
  assertEquals(res.bodyText, method, `method ${method}`);
}

// Request header access: single and duplicate authorization, joined cookies.
{
  const res = await rawRequest(
    server.port,
    "GET /headers HTTP/1.1\r\nHost: example.com\r\n" +
      "Authorization: Bearer a\r\nCookie: a=1\r\nCookie: b=2\r\n" +
      "Accept-Encoding: gzip\r\nConnection: close\r\n\r\n",
  );
  const headers = JSON.parse(res.bodyText);
  assertEquals(headers.authorization, "Bearer a");
  assertEquals(headers.cookie, "a=1; b=2");
  assertEquals(headers.acceptEncoding, "gzip");
  assertEquals(headers.host, "example.com");
}
{
  const res = await rawRequest(
    server.port,
    "GET /headers HTTP/1.1\r\nHost: example.com\r\n" +
      "Authorization: one\r\nAuthorization: two\r\nConnection: close\r\n\r\n",
  );
  const headers = JSON.parse(res.bodyText);
  // The visible Headers object combines duplicate values.
  assertEquals(headers.authorization, "one, two");
}

// Absolute-form request target and query string.
{
  const res = await rawRequest(
    server.port,
    "GET http://example.com/query?x=1&y=2 HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.bodyText, "?x=1&y=2");
}

// Automatic compression chosen from Accept-Encoding.
for (const [encoding, expected] of [
  ["br", "br"],
  ["gzip", "gzip"],
] as const) {
  const res = await rawRequest(
    server.port,
    `GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: ${encoding}\r\nConnection: close\r\n\r\n`,
  );
  assertEquals(res.headers.get("content-encoding"), expected);
  assertEquals(res.headers.get("transfer-encoding"), "chunked");
  assert(res.headers.get("vary")?.toLowerCase().includes("accept-encoding"));
}
{
  const res = await rawRequest(
    server.port,
    "GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.headers.get("content-encoding"), undefined);
  assertEquals(res.bodyText, bigText);
}
{
  // cache-control: no-transform opts the response out of compression.
  const res = await rawRequest(
    server.port,
    "GET /no-transform HTTP/1.1\r\nHost: x\r\nAccept-Encoding: br\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.headers.get("content-encoding"), undefined);
  assertEquals(res.bodyText, bigText);
}

// Streamed response is chunked.
{
  const res = await rawRequest(
    server.port,
    "GET /stream HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.status, 200);
  assertEquals(res.bodyText, "first-second");
  assertEquals(res.headers.get("transfer-encoding"), "chunked");
}

// Large flat/byte responses cross the internal write buffer boundary.
for (const [path, first, length] of [
  ["/big-flat", "q", 200_000],
  ["/big-bytes", "A", 200_000],
] as const) {
  const res = await rawRequest(
    server.port,
    `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
  );
  assertEquals(res.status, 200, path);
  assertEquals(res.headers.get("content-length"), String(length), path);
  assertEquals(res.body.length, length, path);
  assertEquals(res.bodyText[0], first, path);
  assertEquals(res.bodyText[length - 1], first, path);
}

// A large streamed body is delivered chunked without losing data.
{
  const res = await rawRequest(
    server.port,
    "GET /big-stream HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("transfer-encoding"), "chunked");
  assertEquals(res.body.length, 200 * 1024);
  assertEquals(res.bodyText[0], "a");
  assertEquals(res.bodyText[res.bodyText.length - 1], "a");
}

// Bodyless statuses.
for (const code of [204, 304]) {
  const res = await rawRequest(
    server.port,
    `GET /status?code=${code} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
  );
  assertEquals(res.status, code);
  assertEquals(res.body.length, 0);
}

// User headers are preserved (including a trailer hint).
{
  const res = await rawRequest(
    server.port,
    "GET /trailers HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.headers.get("x-custom"), "1");
  assertEquals(res.bodyText, "trailing");
}

// 100-continue is sent before the final response.
{
  const reader = await connect(server.port);
  await reader.write(
    encoder.encode(
      "POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\nExpect: 100-continue\r\nConnection: close\r\n\r\n",
    ),
  );
  // The server writes the interim response before the body.
  const interim = await reader.readResponse();
  assertEquals(interim.status, 100);
  await reader.write(encoder.encode("body"));
  const res = await reader.readResponse();
  assertEquals(res.status, 200);
  assertEquals(res.bodyText, "body");
  reader.close();
}

// Pipelined requests on a keep-alive connection.
{
  const reader = await connect(server.port);
  await reader.write(
    encoder.encode(
      "GET /method HTTP/1.1\r\nHost: x\r\n\r\n" +
        "GET /method HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
    ),
  );
  const first = await reader.readResponse();
  assertEquals(first.bodyText, "GET");
  const second = await reader.readResponse();
  assertEquals(second.bodyText, "GET");
  reader.close();
}

// HTTP/1.0 request: the response is close-delimited and uses HTTP/1.0.
{
  const res = await rawRequest(server.port, "GET / HTTP/1.0\r\n\r\n");
  assertEquals(res.version, "HTTP/1.0");
  assertEquals(res.status, 200);
  assertEquals(res.bodyText, bigText);
}

// HTTP/1.0 with keep-alive can serve a second request on the same socket.
{
  const reader = await connect(server.port);
  await reader.write(
    "GET /method HTTP/1.0\r\nConnection: keep-alive\r\n\r\n" +
      "GET /method HTTP/1.0\r\nConnection: close\r\n\r\n",
  );
  const first = await reader.readResponse();
  assertEquals(first.version, "HTTP/1.0");
  assertEquals(first.bodyText, "GET");
  const second = await reader.readResponse();
  assertEquals(second.bodyText, "GET");
  reader.close();
}

// Malformed request head becomes a 400.
{
  const res = await rawRequest(
    server.port,
    "GET / HTTP/1.1\r\nHost: x\r\nBad Header: x\r\n\r\n",
  );
  assertEquals(res.status, 400);
}

await server.shutdown();

// ---------------------------------------------------------------------------
// Zero-argument handlers use the native fast-response path.
// ---------------------------------------------------------------------------
let zeroIndex = 0;
const zeroServer = await serveZeroArg(() => {
  switch (zeroIndex++) {
    case 0:
      return new Response("plain");
    case 1:
      return new Response(bigText, {
        headers: { "content-type": "text/plain", "x-extra": "1" },
      });
    case 2:
      return new Response("default text", {
        headers: { "content-type": "text/plain;charset=UTF-8" },
      });
    case 3:
      return new Response(null, {
        status: 204,
        headers: { "x-extra": "2" },
      });
    case 4:
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "x-extra": "3" },
      });
    default:
      return new Response("done");
  }
});

for (let i = 0; i < 6; i++) {
  const res = await rawRequest(
    zeroServer.port,
    "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
  );
  assertEquals(res.status, i === 3 ? 204 : 200, `zero-arg response ${i}`);
}
await zeroServer.shutdown();

console.log("ok");
