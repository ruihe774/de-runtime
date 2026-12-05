/* eslint-disable no-console, @typescript-eslint/no-explicit-any -- smoke test: stdout is the output the runner checks */
// The datagram stream options validate NaN (NumberIsNaN must be in scope).
const wt = new WebTransport("https://localhost:1");
wt.ready.catch(() => {});
wt.closed.catch(() => {});
for (const name of ["incomingMaxAge", "outgoingMaxAge"] as const) {
  try {
    (wt.datagrams as any)[name] = NaN;
    throw new Error(`${name} = NaN did not throw`);
  } catch (e) {
    if (!(e instanceof RangeError))
      throw new Error(`${name}: ${e}`, { cause: e });
  }
}
console.log("ok");
