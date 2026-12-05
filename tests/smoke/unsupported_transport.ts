/* eslint-disable no-console, @typescript-eslint/no-explicit-any -- smoke test: stdout is the output the runner checks */
// An unsupported `transport` is a TypeError naming it, not a ReferenceError.
function check(e: unknown) {
  if (
    !(e instanceof TypeError) ||
    e.message !== "Unsupported transport: 'bogus'"
  ) {
    throw new Error(`unexpected error: ${e}`);
  }
}

const args = { transport: "bogus", port: 0 } as any;
try {
  Deno.listen(args);
  throw new Error("listen did not throw");
} catch (e) {
  check(e);
}
try {
  Deno.listenDatagram(args);
  throw new Error("listenDatagram did not throw");
} catch (e) {
  check(e);
}
try {
  await Deno.connect(args);
  throw new Error("connect did not throw");
} catch (e) {
  check(e);
}
console.log("ok");
