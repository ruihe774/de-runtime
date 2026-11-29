// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: a file that uses `Deno.test.only` fails,
// as it does under `deno test`, even though the focused test passes.

Deno.test.only("focused", () => {});

Deno.test("not focused, so not run", () => {
  throw new Error("must not run");
});
