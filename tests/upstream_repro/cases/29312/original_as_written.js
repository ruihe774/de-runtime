// Issue 29312 body verbatim (untrusted data, executed in isolated local sandbox).
Error.prepareStackTrace = function(error, stack) {
    console.log(stack.length);
    let frame = stack[0];
    frame.getFileName();
    frame.getFileName();
}

function x() {
 let  message = " - ";
throw new Error(()=>message);
}

const port = 8090;
(async function () {
const server = Deno.serve({
  onListen() {
  },
  port: port
}, req => {
  return new Response('Server is up!\n', {
    headers: {
      'Content-Type': 'text/plain'
    }
  });
});

async function makeRequest() {
  const url = `http://localhost:${port}/`;
  const response = await fetch(url);
}
await makeRequest();
})();


Object.defineProperty(Array.prototype, "0", {
  get: x,
  set: x
});
