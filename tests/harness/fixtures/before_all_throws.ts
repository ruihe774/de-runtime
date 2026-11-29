// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: a throwing beforeAll hook fails the file
// and no test runs.

Deno.test.beforeAll(() => {
  throw new Error("beforeAll boom");
});

Deno.test("would pass, but does not run", () => {});
