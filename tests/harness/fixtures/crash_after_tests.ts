// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: the process dies after the last test,
// before the runner's summary, so the file is incomplete although every
// reported test passed.

Deno.test("passes", () => {});

Deno.test.afterAll(() => {
  Deno.kill(Deno.pid, "SIGKILL");
});
