/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assertEquals, assertRejects } from "./assert.ts";

const mode = Deno.args[0];
const probe = {
  read: () => Deno.readTextFile(import.meta.filename!),
  // Relative: resolved against the working directory, never written (it must be denied).
  write: () => Deno.writeTextFile("de-runtime-perm-test", "x"),
  // eslint-disable-next-line require-await -- probe table entries must all return a promise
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
  await assertRejects(async () => {
    await probe.write();
  }, "NotCapable");
} else if (mode === "env-scoped") {
  assertEquals(typeof Deno.env.get("HOME"), "string");
  // eslint-disable-next-line require-await -- assertRejects needs a promise-returning function; the sync throw becomes the rejection
  await assertRejects(async () => {
    Deno.env.get("PATH");
  }, "NotCapable");
} else if (mode === "ignored") {
  // `--ignore-read` wins over `--allow-all`; ignored paths surface as
  // NotFound so their existence is not revealed.
  await assertRejects(async () => {
    await probe.read();
  }, "NotFound");
} else if (mode === "revoke") {
  assertEquals(
    (await Deno.permissions.query({ name: "read" })).state,
    "granted",
  );
  assertEquals(
    (await Deno.permissions.revoke({ name: "read" })).state,
    "prompt",
  );
  assertEquals(
    (await Deno.permissions.query({ name: "read" })).state,
    "prompt",
  );
  await assertRejects(async () => {
    await probe.read();
  }, "NotCapable");
} else {
  throw new Error(`unknown mode ${mode}`);
}
console.log("ok");
