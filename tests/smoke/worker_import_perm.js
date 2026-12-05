/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Port of tests/specs/permission/allow_import_worker without jsr:. A worker's
// `permissions.import` list decides what it may import. Run with -A
// --unstable-worker-options; the module host is a local server.
import { assert } from "./assert.ts";

const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  () =>
    new Response("export const v = 1;", {
      headers: { "content-type": "application/javascript" },
    }),
);
const { port } = server.addr;
const url = `http://127.0.0.1:${port}/mod.js`;

const source = `
  try {
    const m = await import(${JSON.stringify(url)});
    postMessage("ok:" + m.v);
  } catch (e) {
    postMessage(e.name + ":" + /import access/.test(e.message));
  }
`;
function run(importPerm) {
  const blob = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  const worker = new Worker(blob, {
    type: "module",
    deno: { permissions: { import: importPerm } },
  });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      reject(new Error(e.message));
    };
  });
}

const allowed = await run([`127.0.0.1:${port}`]);
const refused = await run([]);
await server.shutdown();
assert(allowed === "ok:1", `allowed worker: ${allowed}`);
assert(refused.endsWith(":true"), `denied worker: ${refused}`);
console.log("ok");
