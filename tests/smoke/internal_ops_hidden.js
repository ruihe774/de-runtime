// deno-lint-ignore-file no-console
// removeImportedOps() strips internal ops from Deno.core.ops; the lazy fast-call
// upgrade (triggered by a denied permission-checked call) must not re-add them.
import { assert } from "./assert.ts";

const core = Deno[Deno.internal].core;
const hidden = "op_readable_stream_resource_close";
assert(core.ops[hidden] === undefined, "hidden op should start undefined");
// Each denied call goes through a permission-checked op.
for (
  const fn of [
    () => new Deno.Command("id").outputSync(),
    () => Deno.readTextFileSync("/etc/hostname"),
    () => Deno.env.get("HOME"),
    () => Deno.writeTextFileSync("x", "x"),
  ]
) {
  try {
    fn();
  } catch { /* NotCapable */ }
}
assert(core.ops[hidden] === undefined, "hidden op must not be re-exposed");
console.log("ok");
