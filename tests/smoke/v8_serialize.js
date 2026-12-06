/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
const { serialize, deserialize } = Deno.x;
const value = {
  a: 1,
  b: [1n, "x", new Date(0)],
  m: new Map([[1, 2]]),
  u: new Uint8Array([1, 2, 3]),
};
const bytes = serialize(value);
if (!(bytes instanceof Uint8Array) || bytes.buffer instanceof SharedArrayBuffer)
  throw new Error("not a Uint8Array over an ArrayBuffer");
function check(out) {
  if (
    out.a !== 1 ||
    out.b[0] !== 1n ||
    out.b[2].getTime() !== 0 ||
    out.m.get(1) !== 2 ||
    out.u[2] !== 3
  )
    throw new Error("round trip mismatch");
}
check(deserialize(bytes));
check(deserialize(bytes.buffer));
const shared = new SharedArrayBuffer(bytes.length);
new Uint8Array(shared).set(bytes);
check(deserialize(shared));
check(deserialize(new Uint8Array(shared)));
const padded = new Uint8Array(bytes.length + 4);
padded.set(bytes, 2);
check(deserialize(new Uint8Array(padded.buffer, 2, bytes.length)));
console.log("ok");
