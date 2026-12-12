// Adapted from issue 29312 (loopback port, bounded; core mechanism unchanged).
Error.prepareStackTrace = function (error, stack) {
  console.log("prepareStackTrace called, stack.length=" + stack.length);
  let frame = stack[0];
  frame.getFileName();
  frame.getFileName();
};

function x() {
  let message = " - ";
  throw new Error(() => message);
}

const port = 18931;
(async function () {
  const server = Deno.serve({ onListen() {}, port: port }, (req) => {
    return new Response("Server is up!\n", {
      headers: { "Content-Type": "text/plain" },
    });
  });

  async function makeRequest() {
    const url = `http://localhost:${port}/`;
    const response = await fetch(url);
    console.log("fetch status=" + response.status);
  }
  await makeRequest();
  console.log("request done; closing server");
  await server.shutdown();
})();

Object.defineProperty(Array.prototype, "0", { get: x, set: x });
