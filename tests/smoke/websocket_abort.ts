/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Aborting Deno.serve's signal while a WebSocket is open must close the client
// cleanly: the server's close frame must not carry the reserved code 1005
// (the client rejected it as "Invalid close code"). Regression test for the
// `websocketWriteLock` unit test (denoland/deno#18700).
const ac = new AbortController();
const listening = Promise.withResolvers<{ port: number }>();
const server = Deno.serve({
  handler: (req) => {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = () => ac.abort();
    return response;
  },
  signal: ac.signal,
  hostname: "127.0.0.1",
  port: 0,
  onListen: (addr) => listening.resolve(addr),
});
const { port } = await listening.promise;

const ws = new WebSocket(`ws://127.0.0.1:${port}`);
let errored: string | undefined;
ws.onerror = (e) => (errored = (e as ErrorEvent).message);
ws.onopen = () => ws.send("ping");
const closed = await new Promise<CloseEvent>(
  (resolve) => (ws.onclose = resolve),
);
await server.finished;
if (errored !== undefined) throw new Error(`client error: ${errored}`);
if (closed.code !== 1005) {
  throw new Error(`unexpected close code ${closed.code}`);
}
console.log("ok");
