/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert, assertEquals } from "./assert.ts";

// Run permission defaults to "prompt"; with no TTY attached a missing
// permission is denied rather than prompted for.
assertEquals((await Deno.permissions.query({ name: "run" })).state, "prompt");

let error;
try {
  await new Deno.Command(Deno.execPath(), {
    args: ["eval", "1"],
  }).output();
} catch (e) {
  error = e;
}
assert(
  error !== undefined && error.name === "NotCapable",
  `expected NotCapable, got ${error}`,
);

// `--allow-run` was not passed, so the specific command is not granted.
const commandState = (
  await Deno.permissions.query({
    name: "run",
    command: Deno.execPath(),
  })
).state;
assert(commandState !== "granted", `unexpected state ${commandState}`);

// With no TTY the prompt cannot be answered, so requesting a run permission
// is denied rather than granted.
assertEquals(
  (
    await Deno.permissions.request({
      name: "run",
      command: Deno.execPath(),
    })
  ).state,
  "denied",
);

console.log("ok");
