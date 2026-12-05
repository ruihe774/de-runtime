/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Built-ins must not run user code installed on globals after startup:
// WebTransport used `Promise.withResolvers`, and a client WebSocket read the
// `%TypedArray%.prototype.buffer` getter of each binary frame.
const proto = Object.getPrototypeOf(Uint8Array.prototype);
const bufferGetter = Object.getOwnPropertyDescriptor(proto, "buffer")!;
const withResolvers = Promise.withResolvers;

// WebTransport constructor.
Promise.withResolvers = () => {
  throw new Error("patched Promise.withResolvers ran");
};
let constructorError: unknown;
try {
  // Field initializers run first; a bad URL then fails fast with a SyntaxError.
  new WebTransport("not a url");
} catch (e) {
  constructorError = e;
} finally {
  Promise.withResolvers = withResolvers;
}

if (
  !(constructorError instanceof DOMException) ||
  constructorError.name !== "SyntaxError"
) {
  throw new Error(`WebTransport constructor: ${constructorError}`);
}

// Client WebSocket binary frame.
const ac = new AbortController();
const listening = Promise.withResolvers<{ port: number }>();
const server = Deno.serve({
  handler: (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = () =>
      socket.send(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    return response;
  },
  signal: ac.signal,
  hostname: "127.0.0.1",
  port: 0,
  onListen: (addr) => listening.resolve(addr),
});
const { port } = await listening.promise;
const ws = new WebSocket(`ws://127.0.0.1:${port}`);
ws.binaryType = "arraybuffer";
ws.onopen = () => {
  Object.defineProperty(proto, "buffer", {
    get() {
      return new ArrayBuffer(1);
    },
    configurable: true,
  });
  ws.send("go");
};
const message = await new Promise<MessageEvent>((resolve, reject) => {
  ws.onmessage = resolve;
  ws.onerror = (e) => reject(new Error((e as ErrorEvent).message));
});
Object.defineProperty(proto, "buffer", bufferGetter);
ws.close();
ac.abort();
await server.finished;
if (message.data.byteLength !== 8) {
  throw new Error(`received ${message.data.byteLength} bytes, expected 8`);
}
console.log("ok");
