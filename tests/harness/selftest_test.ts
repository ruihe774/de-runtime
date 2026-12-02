// Copyright 2018-2026 the Deno authors. MIT license.

// Self-test for tests/harness/runner.ts: every case here must pass. It checks
// that the runner implements the `Deno.test` features the unit tests rely on.

import { assert, assertEquals, assertThrows } from "@std/assert";

Deno.test("name and function overload", () => {});

Deno.test(function namedFunction() {});

Deno.test({ name: "definition object", fn() {} });

Deno.test({ permissions: { read: true } }, function optionsThenFn() {});

Deno.test.ignore("ignored tests are not run", () => {
  throw new Error("must not run");
});

Deno.test({ ignore: true }, function ignoredByOption() {
  throw new Error("must not run");
});

Deno.test({ permissions: "none" }, function permissionsNoneDeniesRead() {
  assertThrows(
    () => Deno.readTextFileSync("tests/harness/runner.ts"),
    Deno.errors.NotCapable,
  );
});

Deno.test(
  { permissions: { read: ["tests/harness"] } },
  function permissionsScopedRead() {
    Deno.readTextFileSync("tests/harness/runner.ts");
    assertThrows(
      () => Deno.readTextFileSync("import_map.json"),
      Deno.errors.NotCapable,
    );
  },
);

Deno.test("permissions are restored after a test", async () => {
  assertEquals(
    (await Deno.permissions.query({ name: "read" })).state,
    "granted",
  );
  Deno.readTextFileSync("import_map.json");
});

Deno.test("steps", async (t) => {
  let ran = 0;
  assert(await t.step("passing step", () => ran++));
  assert(await t.step({ name: "step with options", fn: () => ran++ }));
  assert(
    await t.step("nested", async (t2) => {
      assert(await t2.step("inner", () => ran++));
    }),
  );
  assertEquals(ran, 3);
});

Deno.test("exit is intercepted", () => {
  assertThrows(
    () => Deno.exit(3),
    Error,
    "attempted to exit with exit code: 3",
  );
});

Deno.test("a zero exit code is not a failure", () => {
  Deno.exitCode = 0;
});
