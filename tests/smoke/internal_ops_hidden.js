/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// removeImportedOps() strips internal ops from Deno.core.ops. Nothing that runs
// later (loading residual extension modules, permission-checked calls) may add
// them back.
import { assert } from "./assert.ts";

const core = Deno[Deno.internal].core;
const hidden = "op_readable_stream_resource_close";
const visible = ["op_base64_encode_from_buffer", "op_set_exit_code"];
const onlyVisible = () =>
  Object.keys(core.ops).every((name) => visible.includes(name));
assert(core.ops[hidden] === undefined, "hidden op should start undefined");
assert(onlyVisible(), `unexpected ops: ${Object.keys(core.ops)}`);
// Each denied call goes through a permission-checked op.
for (const fn of [
  () => new Deno.Command("id").outputSync(),
  () => Deno.readTextFileSync("/etc/hostname"),
  () => Deno.env.get("HOME"),
  () => Deno.writeTextFileSync("x", "x"),
]) {
  try {
    fn();
  } catch {
    /* NotCapable */
  }
}
assert(core.ops[hidden] === undefined, "hidden op must not be re-exposed");
assert(onlyVisible(), `unexpected ops: ${Object.keys(core.ops)}`);
console.log("ok");
