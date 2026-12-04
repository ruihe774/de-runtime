// Same as original_adapted.js but without the Array.prototype "0" accessor.
Error.prepareStackTrace = function (error, stack) {
  let frame = stack[0];
  frame.getFileName();
  frame.getFileName();
};
const port = 18932;
(async function () {
  const server = Deno.serve({ onListen() {}, port: port }, () =>
    new Response("Server is up!\n", { headers: { "Content-Type": "text/plain" } })
  );
  const response = await fetch(`http://localhost:${port}/`);
  console.log("fetch status=" + response.status);
  console.log("frame file=" + (function foo() { try { null.x; } catch (e) { e.stack; } return "ok"; })());
  await server.shutdown();
  console.log("done");
})();
