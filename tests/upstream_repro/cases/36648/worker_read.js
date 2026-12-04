// Worker created with a narrowed permission set (`read: false`) reads a file
// that the parent never granted either. With a permission broker configured,
// every check is forwarded to the broker before the worker's own permission
// state is consulted, so the worker option cannot deny anything.
const target = Deno.args[0];
const workerSource = `
const path = ${JSON.stringify(target)};
try {
  const data = Deno.readTextFileSync(path);
  postMessage({ ok: true, data });
} catch (error) {
  postMessage({ ok: false, name: error.name, message: error.message });
}
`;
const url = "data:application/typescript;base64," + btoa(workerSource);
const worker = new Worker(url, {
  type: "module",
  deno: { permissions: { read: false } },
});
const result = await new Promise((resolve, reject) => {
  worker.onmessage = (event) => resolve(event.data);
  worker.onerror = (event) => reject(event.error ?? new Error(event.message));
});
console.log(JSON.stringify(result));
worker.terminate();
