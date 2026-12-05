/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert } from "./assert.ts";

// The Node IPC channel is gone: `stdin: "ipc_for_internal_use"` is rejected
// like any other unknown stdio value.
let error;
try {
  new Deno.Command(Deno.execPath(), {
    args: ["eval", "1"],
    stdin: "ipc_for_internal_use",
  }).spawn();
} catch (e) {
  error = e;
}
assert(error !== undefined, "expected spawn to throw");

console.log("ok");
