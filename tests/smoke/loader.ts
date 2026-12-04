/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Module loader details: `with { type: "text" | "bytes" }`, redirects and
// content types of remote modules. Serves its own modules from a local server.
import { assert, assertEquals, toFileUrl } from "./assert.ts";

const server = Deno.serve({ port: 0, onListen() {} }, (req) => {
  const url = new URL(req.url);
  const js = { "content-type": "text/javascript" };
  switch (url.pathname) {
    case "/start.js": // redirects: relative imports resolve against /real/
      return new Response(null, {
        status: 302,
        headers: { location: "/real/mod.js" },
      });
    case "/real/mod.js":
      return new Response(
        'import { dep } from "./dep.js"; export default dep;',
        { headers: js },
      );
    case "/real/dep.js":
      return new Response('export const dep = "from real/dep.js";', {
        headers: js,
      });
    case "/page.html": // not a module
      return new Response("export const x = 1;", {
        headers: { "content-type": "text/html" },
      });
    case "/plain.js": // text/plain falls back to the extension
      return new Response("export default 'plain ok';", {
        headers: { "content-type": "text/plain" },
      });
    case "/data.txt":
      return new Response("\ufeffremote text", {
        headers: { "content-type": "text/plain" },
      });
    // What the download sends (esm.sh and others pick a build from it).
    case "/user-agent.js":
      return new Response(
        `export default ${JSON.stringify(req.headers.get("user-agent"))};`,
        { headers: js },
      );
    default:
      return new Response("not found", { status: 404 });
  }
});
const base = `http://localhost:${server.addr.port}`;

assertEquals((await import(`${base}/start.js`)).default, "from real/dep.js");
assertEquals((await import(`${base}/plain.js`)).default, "plain ok");
assertEquals(
  (await import(`${base}/user-agent.js`)).default,
  navigator.userAgent,
);

// A 404 is "Module not found", like a missing local module.
let notFound = "";
await import(`${base}/missing.js`).catch((e) => (notFound = String(e)));
assertEquals(notFound, `TypeError: Module not found "${base}/missing.js".`);

let error = "";
await import(`${base}/page.html`).catch((e) => (error = String(e)));
assert(error.includes("Unknown module"), `text/html is not a module: ${error}`);

// A BOM is stripped from text imports; any extension works.
const dir = Deno.makeTempDirSync();
Deno.writeTextFileSync(`${dir}/file`, "\ufeffhello text");
const textUrl = `${toFileUrl(dir)}/file`;
const text = await import(textUrl, { with: { type: "text" } });
assertEquals(text.default, "hello text");
assertEquals(
  (await import(`${base}/data.txt`, { with: { type: "text" } })).default,
  "remote text",
);
// `bytes` needs --unstable-raw-imports.
let bytesError = "";
await import(textUrl, { with: { type: "bytes" } }).catch(
  (e) => (bytesError = String(e)),
);
assert(bytesError.includes("not a valid module type"), bytesError);

Deno.removeSync(dir, { recursive: true });
await server.shutdown();
console.log("ok");
