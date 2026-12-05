/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Web Workers get the main thread's Deno.args and --seed, and a worker whose
// blob: URL is revoked right after `new Worker()` still starts (the root blob
// is captured when the worker is created).
// `--seed` seeds crypto per isolate (Math.random is seeded by a V8 flag).
const first = crypto.getRandomValues(new Uint8Array(8)).join();

function run(url) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(url, { type: "module" });
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      reject(e.error ?? new Error(e.message));
    };
  });
}

const code =
  "postMessage([Deno.args.join(), crypto.getRandomValues(new Uint8Array(8)).join()])";
const [args, random] = await run(
  "data:text/javascript," + encodeURIComponent(code),
);
let started = 0;
for (let i = 0; i < 30; i++) {
  const url = URL.createObjectURL(
    new Blob([code], { type: "text/javascript" }),
  );
  const worker = run(url);
  URL.revokeObjectURL(url);
  await worker;
  started++;
}
console.log(
  args,
  random === first ? "seeded" : `not seeded (${random} vs ${first})`,
  `revoked blob workers started: ${started}`,
);
