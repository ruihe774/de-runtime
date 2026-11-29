import { assertEquals, assertRejects } from "./assert.ts";

const mode = Deno.args[0];
const probe = {
  read: () => Deno.readTextFile(import.meta.filename!),
  // Relative: resolved against the working directory, never written (it must be denied).
  write: () => Deno.writeTextFile("de-runtime-perm-test", "x"),
  env: async () => Deno.env.get("HOME"),
  run: () => new Deno.Command("echo").output(),
  net: () => fetch("http://127.0.0.1:8080/"),
};
if (mode === "denied") {
  for (const [name, fn] of Object.entries(probe)) {
    try {
      await fn();
    } catch (e) {
      assertEquals((e as Error).name, "NotCapable", name);
      continue;
    }
    throw new Error(`${name} was not denied`);
  }
} else if (mode === "read-only") {
  await probe.read();
  await assertRejects(async () => { await probe.write(); }, "NotCapable");
} else if (mode === "env-scoped") {
  assertEquals(typeof Deno.env.get("HOME"), "string");
  await assertRejects(async () => { Deno.env.get("PATH"); }, "NotCapable");
}
console.log("ok");
