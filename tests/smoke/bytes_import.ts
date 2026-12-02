// deno-lint-ignore-file no-console
import bytes from "./hello.js" with { type: "bytes" };
console.log(
  bytes instanceof Uint8Array,
  new TextDecoder().decode(bytes).trim().length > 0,
);
