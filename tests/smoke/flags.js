// deno-lint-ignore-file no-console
// Prints what the runtime flags changed; see run.sh.
console.log(
  String(globalThis.location?.href),
  typeof Deno.listenDatagram,
  Deno.args.join(","),
);
