/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Prints what the runtime flags changed; see run.sh.
console.log(
  String(globalThis.location?.href),
  typeof Deno.listenDatagram,
  Deno.args.join(","),
);
