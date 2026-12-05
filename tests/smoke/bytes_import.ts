/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import bytes from "./hello.js" with { type: "bytes" };
console.log(
  bytes instanceof Uint8Array,
  new TextDecoder().decode(bytes).trim().length > 0,
);
