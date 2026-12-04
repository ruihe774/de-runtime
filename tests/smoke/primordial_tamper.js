/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Body/URL/FormData/EventSource serialization must not call user-patchable methods.
const assertEq = (a, b, m) => {
  if (a !== b)
    throw new Error(
      `${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`,
    );
};

// URLSearchParams subclass overriding toString: url.search and bodies use the list.
class Evil extends URLSearchParams {
  toString() {
    return "evil=1";
  }
}
const url = new URL("http://x/");
const params = new Evil("a=1");
// Attach via the URL's own searchParams, then mutate (calls the internal update).
url.search = "a=1";
url.searchParams.append("b", "2");
assertEq(url.search, "?a=1&b=2", "url.search");
assertEq(await new Response(params).text(), "a=1", "body of subclass");

// FormData with a patched iterator.
const fd = new FormData();
fd.append("k", "v");
const origIter = FormData.prototype[Symbol.iterator];
FormData.prototype[Symbol.iterator] = function* () {
  yield ["evil", "x"];
};
const text = await new Response(fd).text();
FormData.prototype[Symbol.iterator] = origIter;
assertEq(
  text.includes('name="k"') && !text.includes("evil"),
  true,
  "formdata body",
);

// EventSource with patched ReadableStream.prototype.pipeThrough / values.
const server = Deno.serve(
  { port: 0, onListen() {} },
  () =>
    new Response("data: hello\n\n", {
      headers: { "content-type": "text/event-stream" },
    }),
);
const origPipe = ReadableStream.prototype.pipeThrough;
const origValues = ReadableStream.prototype.values;
const es = new EventSource(`http://127.0.0.1:${server.addr.port}/`);
ReadableStream.prototype.pipeThrough = () => {
  throw new Error("patched pipeThrough called");
};
ReadableStream.prototype.values = () => {
  throw new Error("patched values called");
};
ReadableStream.prototype[Symbol.asyncIterator] =
  ReadableStream.prototype.values;
const data = await new Promise((resolve, reject) => {
  es.onmessage = (e) => resolve(e.data);
  es.onerror = () => reject(new Error("eventsource error"));
});
ReadableStream.prototype.pipeThrough = origPipe;
ReadableStream.prototype.values = origValues;
es.close();
await server.shutdown();
assertEq(data, "hello", "eventsource data");
console.log("ok");
