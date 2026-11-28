// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the smoke tests: the runner must report each of these failures.

Deno.test("throws", () => {
  throw new Error("boom");
});

Deno.test("failed step fails the test", async (t) => {
  await t.step("bad", () => {
    throw new Error("step boom");
  });
});

Deno.test("sets the exit code", () => {
  Deno.exitCode = 2;
});

Deno.test("unhandled rejection is attributed to the test", () => {
  Promise.reject(new Error("rejected"));
});

Deno.test("passes", () => {});
