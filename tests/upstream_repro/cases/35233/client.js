const port = Number(Deno.args[0]);
const scheme = Deno.args[1];
const url = `${scheme}://127.0.0.1:${port}/`;
console.log("url", url);
const res = await fetch(url);
console.log("status", res.status);
console.log("content-length", res.headers.get("content-length"));
console.log("content-type", res.headers.get("content-type"));
try {
  const bytes = await res.arrayBuffer();
  console.log("bytes", bytes.byteLength);
} catch (e) {
  console.log("ERROR", e.name + ": " + e.message);
  throw e;
}
