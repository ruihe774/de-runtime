// Issue 27893: how quickly does fetching + streaming a response body notice a
// network interruption? The server sends headers and one partial chunk, then
// breaks the connection (mode is in the URL path).
const url = Deno.args[0];
const start = Date.now();
const res = await fetch(url);
console.log("fetch resolved after", Date.now() - start, "ms, status", res.status);
const reader = res.body.getReader();
let total = 0;
try {
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      console.log("done after", Date.now() - start, "ms, bytes", total);
      break;
    }
    total += value.byteLength;
    console.log("read", value.byteLength, "bytes after", Date.now() - start, "ms");
  }
} catch (e) {
  console.log(
    "read error after", Date.now() - start, "ms:", e.name + ":", e.message,
  );
}
