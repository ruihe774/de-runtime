// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: a throwing afterAll hook fails the file.

Deno.test("passes", () => {});

Deno.test.afterAll(() => {
  throw new Error("afterAll boom");
});
