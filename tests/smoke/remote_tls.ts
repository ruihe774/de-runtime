/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Remote module fetching: `--cert`, `--unsafely-ignore-certificate-errors`,
// `Content-Encoding` and the https -> http import rule. Serves its own modules
// over https (test certificate of tests/testdata/tls) and runs the runtime on
// them; the Download/DANGER log lines depend on the logger and are not checked.
import { assert, assertEquals, fromFileUrl } from "./assert.ts";

const tls = new URL("../testdata/tls/", import.meta.url);
const rootCa = fromFileUrl(new URL("RootCA.pem", tls));
const encode = (text: string, format: CompressionFormat) =>
  new Response(
    new Blob([text]).stream().pipeThrough(new CompressionStream(format)),
  ).bytes();

const server = Deno.serve(
  {
    port: 0,
    hostname: "127.0.0.1",
    cert: Deno.readTextFileSync(new URL("localhost.crt", tls)),
    key: Deno.readTextFileSync(new URL("localhost.key", tls)),
    onListen() {},
  },
  async (req) => {
    const js = { "content-type": "text/javascript" };
    switch (new URL(req.url).pathname) {
      case "/mod.js":
        return new Response("export default 'tls ok';", { headers: js });
      case "/gzip.js":
        return new Response(await encode("export default 'gzip ok';", "gzip"), {
          headers: { ...js, "content-encoding": "gzip" },
        });
      case "/deflate.js":
        return new Response(
          await encode("export default 'deflate ok';", "deflate"),
          { headers: { ...js, "content-encoding": "deflate" } },
        );
      case "/to_http.js":
        return new Response('import "http://localhost:1/x.js";', {
          headers: js,
        });
      default:
        return new Response("not found", { status: 404 });
    }
  },
);
const port = server.addr.port;

async function run(flags: string[], source: string) {
  const dir = Deno.makeTempDirSync();
  const file = `${dir}/main.js`;
  Deno.writeTextFileSync(file, source);
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-import", ...flags, file],
    env: { DE_RUNTIME_DIR: `${dir}/cache` },
    clearEnv: false,
  }).output();
  const dec = new TextDecoder();
  return { code, out: dec.decode(stdout), err: dec.decode(stderr) };
}
const url = (path: string, host = "localhost") =>
  `https://${host}:${port}${path}`;
const main = (path: string, host?: string) =>
  `import m from "${url(path, host)}"; console.log(m);`;

// Untrusted by default, trusted with --cert.
let r = await run([], main("/mod.js"));
assertEquals(r.code, 1);
assert(r.err.includes("invalid peer certificate"), r.err);
assert(r.err.includes("Import 'https://localhost:"), r.err);
r = await run(["--cert", rootCa], main("/mod.js"));
assertEquals([r.code, r.out.trim()], [0, "tls ok"]);

// --unsafely-ignore-certificate-errors: for the listed hosts, or for all.
r = await run(
  ["--unsafely-ignore-certificate-errors=localhost"],
  main("/mod.js"),
);
assertEquals([r.code, r.out.trim()], [0, "tls ok"]);
r = await run(["--unsafely-ignore-certificate-errors"], main("/mod.js"));
assertEquals([r.code, r.out.trim()], [0, "tls ok"]);
r = await run(
  ["--unsafely-ignore-certificate-errors=example.com"],
  main("/mod.js"),
);
assertEquals(r.code, 1);
assert(r.err.includes("invalid peer certificate"), r.err);

// Compressed responses are decoded.
r = await run(["--cert", rootCa], main("/gzip.js"));
assertEquals([r.code, r.out.trim()], [0, "gzip ok"]);
r = await run(["--cert", rootCa], main("/deflate.js"));
assertEquals([r.code, r.out.trim()], [0, "deflate ok"]);

// A module imported via https may not import an http one.
r = await run(["--cert", rootCa], main("/to_http.js"));
assertEquals(r.code, 1);
assert(
  r.err.includes(
    "Modules imported via https are not allowed to import http modules.",
  ),
  r.err,
);
await server.shutdown();
console.log("ok");
