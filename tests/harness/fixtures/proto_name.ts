// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: a failing test whose name is also a
// property of Object.prototype. It is not in any expectations list, so it must
// fail the run (a lookup that walks the prototype chain would take it for a
// listed test).

Deno.test("constructor", () => {
  throw new Error("really failing");
});
