/* eslint-disable no-console, @typescript-eslint/no-explicit-any -- smoke test: stdout is the output the runner checks */
// QUIC variable-length integers round-trip across the width boundaries (the
// 2/4/8-byte forms carry 14/30/62 bits).
import { assert } from "./assert.ts";

const { encodeVarint, decodeVarint } = (Deno as any)[(Deno as any).internal]
  .webTransportVarint;

const cases: [bigint, number][] = [
  [0n, 1],
  [63n, 1],
  [64n, 2],
  [4096n, 2],
  [16383n, 2],
  [16384n, 4],
  [268435456n, 4],
  [1073741823n, 4],
  [1073741824n, 8],
  [2n ** 60n, 8],
  [2n ** 62n - 1n, 8],
];
for (const [value, length] of cases) {
  const encoded = encodeVarint(value);
  assert(encoded.length === length, `${value}: length ${encoded.length}`);
  const decoded = decodeVarint(encoded);
  assert(decoded === value, `${value}: decoded ${decoded}`);
}
console.log("ok");
