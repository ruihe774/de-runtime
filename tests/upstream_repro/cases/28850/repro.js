// Retained-surface equivalent of issue 28850 without npm Vite:
// a successful Deno.serve response still aborts the handler's request.signal
// with AbortError "The request has been cancelled." (the abort that Vite's
// proxy logs as "ws proxy error: AbortError...").
let resolveAbort;
const abortPromise = new Promise((r) => (resolveAbort = r));

const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen: () => {} },
  (req) => {
    // Vite attaches an abort handler to the incoming request signal.
    req.signal.addEventListener(
      "abort",
      () => resolveAbort(req.signal.reason),
      { once: true },
    );
    return new Response("Hello from the backend!");
  },
);
const port = server.addr.port;

const res = await fetch(`http://127.0.0.1:${port}/`);
const text = await res.text();
console.log("client succeeded:", res.status, JSON.stringify(text));

const outcome = await Promise.race([
  abortPromise.then((reason) => `${reason.name}: ${reason.message}`),
  new Promise((r) => setTimeout(() => r("none"), 2000)),
]);
console.log("server request.signal abort after successful response:", outcome);
await server.shutdown();
