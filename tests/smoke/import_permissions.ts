/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Import permissions: --allow-import / --deny-import for remote modules (also
// on redirects), remote main modules, remote -> local imports, and dynamic
// imports of local files (statically analyzable ones need no --allow-read).
// Runs de-runtime children with different flags against a local server.
import { assert } from "./assert.ts";

const js = { "content-type": "text/javascript" };
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  (req) => {
    const url = new URL(req.url);
    switch (url.pathname) {
      case "/mod.js":
        return new Response("export const value = 7;", { headers: js });
      case "/redirect.js": // another host name (and so another permission)
        return new Response(null, {
          status: 302,
          headers: { location: `http://localhost:${server.addr.port}/mod.js` },
        });
      case "/main.js":
        return new Response(
          'import { value } from "./mod.js"; console.log("main", value);',
          { headers: js },
        );
      case "/main_other_host.js":
        return new Response(
          `import "http://localhost:${server.addr.port}/mod.js";`,
          { headers: js },
        );
      case "/main_local.js":
        return new Response('import "file:///etc/hostname";', { headers: js });
      default:
        return new Response("not found", { status: 404 });
    }
  },
);
const port = server.addr.port;
const host = `127.0.0.1:${port}`;
const base = `http://${host}`;

const dir = Deno.makeTempDirSync();
Deno.writeTextFileSync(`${dir}/a.js`, "export default 'a';");
Deno.writeTextFileSync(`${dir}/b.js`, "export default 'b';");
Deno.writeTextFileSync(
  `${dir}/static.js`,
  'console.log("static", (await import("./a.js")).default);',
);
Deno.writeTextFileSync(
  `${dir}/computed.js`,
  'console.log("computed", (await import("./" + "a.js")).default);',
);
Deno.writeTextFileSync(
  `${dir}/worker.js`,
  `const lit = (await import("./a.js")).default;
   let computed = "allowed";
   try { await import("./" + "b.js"); } catch { computed = "denied"; }
   postMessage(lit + " " + computed);`,
);
Deno.writeTextFileSync(
  `${dir}/parent.js`,
  `const w = new Worker(import.meta.resolve("./worker.js"), {
     type: "module",
     deno: { permissions: { read: false } },
   });
   w.onmessage = (e) => { console.log("worker", e.data); w.terminate(); };`,
);
Deno.writeTextFileSync(`${dir}/main_remote.js`, `import "${base}/mod.js";`);

async function run(args: string[]): Promise<{ code: number; output: string }> {
  const { code, stdout, stderr } = await new Command(Deno.execPath(), {
    args: ["run", ...args],
    cwd: dir,
  }).output();
  const decoder = new TextDecoder();
  return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
}
const Command = Deno.Command;

async function expectFail(args: string[], message: string) {
  const { code, output } = await run(args);
  assert(code !== 0 && output.includes(message), `${args}: ${output}`);
}
async function expectOk(args: string[], message: string) {
  const { code, output } = await run(args);
  assert(code === 0 && output.includes(message), `${args}: ${output}`);
}

// Remote modules need --allow-import (the default hosts do not include us).
await expectFail(
  ["main_remote.js"],
  `Requires import access to "${host}", run again with the --allow-import flag`,
);
await expectOk([`--allow-import=${host}`, "main_remote.js"], "");
await expectOk(["--allow-import", "main_remote.js"], "");
await expectFail(
  ["--allow-import", "--deny-import=127.0.0.1", "main_remote.js"],
  "Requires import access",
);
await expectFail(
  ["--allow-import=other.host", "main_remote.js"],
  "Requires import access",
);

// Every redirect hop is checked.
Deno.writeTextFileSync(`${dir}/redirect.js`, `import "${base}/redirect.js";`);
await expectFail(
  [`--allow-import=${host}`, "redirect.js"],
  `Requires import access to "localhost:${port}"`,
);
await expectOk([`--allow-import=${host},localhost:${port}`, "redirect.js"], "");
// ... also when the response comes from the cache.
await expectFail(
  [`--allow-import=${host}`, "redirect.js"],
  `Requires import access to "localhost:${port}"`,
);

// A remote main module allows its own host, and only that.
await expectOk([`${base}/main.js`], "main 7");
await expectFail(
  [`${base}/main_other_host.js`],
  `Requires import access to "localhost:${port}"`,
);
await expectFail(
  ["--allow-import", `${base}/main_local.js`],
  "Remote modules are not allowed to import local modules",
);

// Dynamic imports of local files: literal specifiers need no read access.
await expectOk(["static.js"], "static a");
await expectFail(["computed.js"], 'Requires read access to "');
await expectOk(["--allow-read", "computed.js"], "computed a");

// A worker's dynamic imports are checked against the worker's permissions.
await expectOk(
  ["--allow-read", "--unstable-worker-options", "parent.js"],
  "worker a denied",
);

await server.shutdown();
console.log("ok");
