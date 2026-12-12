// denoland/deno#27753: worker.onerror should expose the thrown error in
// ErrorEvent.error (the issue reports it is null).
const worker = new Worker(new URL("./worker.js", import.meta.url).href, {
  type: "module",
});

worker.onerror = (e) => {
  console.log("onerror fired");
  console.log(`message=${JSON.stringify(e.message)}`);
  console.log(`filename=${JSON.stringify(e.filename)}`);
  console.log(`error===null: ${e.error === null}`);
  console.log(`error typeof: ${typeof e.error}`);
  console.log(`error object tag: ${Object.prototype.toString.call(e.error)}`);
  if (e.error) console.log(`error message: ${e.error.message}`);
  worker.terminate();
  Deno.exit(0);
};

setTimeout(() => {
  console.log("timeout: error event was not observed");
  Deno.exit(2);
}, 5000);
