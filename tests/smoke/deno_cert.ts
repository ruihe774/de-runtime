/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// `DENO_CERT`: a PEM file of extra CA certificates, used like `--cert` when
// no `--cert` is given (as upstream, `--cert` replaces it). Serves over https
// with the test certificate of tests/testdata/tls and runs the runtime with
// `fetch()` and a remote import. Also checks the hint of an untrusted
// certificate, which points at them.
import { assert, assertEquals, fromFileUrl } from "./assert.ts";

const tls = new URL("../testdata/tls/", import.meta.url);
const rootCa = fromFileUrl(new URL("RootCA.pem", tls));
const server = Deno.serve(
  {
    port: 0,
    hostname: "127.0.0.1",
    cert: Deno.readTextFileSync(new URL("localhost.crt", tls)),
    key: Deno.readTextFileSync(new URL("localhost.key", tls)),
    onListen() {},
  },
  (req) =>
    new URL(req.url).pathname === "/mod.js"
      ? new Response("export default 'import ok';", {
          headers: { "content-type": "text/javascript" },
        })
      : new Response("fetch ok"),
);
const origin = `https://localhost:${server.addr.port}`;

async function run(
  flags: string[],
  env: Record<string, string>,
  source: string,
) {
  const dir = Deno.makeTempDirSync();
  const file = `${dir}/main.js`;
  Deno.writeTextFileSync(file, source);
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", ...flags, file],
    env: { DE_RUNTIME_DIR: `${dir}/cache`, NO_COLOR: "1", ...env },
    clearEnv: false,
  }).output();
  const dec = new TextDecoder();
  return { code, out: dec.decode(stdout).trim(), err: dec.decode(stderr) };
}
const both = `import m from "${origin}/mod.js";
console.log(m, await (await fetch("${origin}/")).text());`;

// Untrusted without a CA file; the hint names --cert and DENO_CERT.
let r = await run([], {}, `await fetch("${origin}/");`);
assertEquals(r.code, 1);
assert(r.err.includes("invalid peer certificate: UnknownIssuer"), r.err);
// (The hints are underlined even with NO_COLOR, as upstream.)
assert(r.err.includes("--cert <CA_FILE>"), r.err);
assert(r.err.includes("DENO_CERT=<CA_FILE>"), r.err);
assert(!r.err.includes("DENO_TLS_CA_STORE"), r.err);

// DENO_CERT is trusted by fetch() and by the module loader.
r = await run([], { DENO_CERT: rootCa }, both);
assertEquals([r.code, r.out], [0, "import ok fetch ok"], r.err);

// --cert replaces DENO_CERT, so a broken DENO_CERT does not matter then...
r = await run(["--cert", rootCa], { DENO_CERT: "/does-not-exist.pem" }, both);
assertEquals([r.code, r.out], [0, "import ok fetch ok"], r.err);
// ...and is an error otherwise. An empty DENO_CERT is ignored.
r = await run([], { DENO_CERT: "/does-not-exist.pem" }, both);
assertEquals(r.code, 1);
assert(r.err.includes("Failed opening CA file `/does-not-exist.pem`"), r.err);
r = await run([], { DENO_CERT: "" }, `console.log("ok");`);
assertEquals([r.code, r.out], [0, "ok"], r.err);

await server.shutdown();
console.log("ok");
