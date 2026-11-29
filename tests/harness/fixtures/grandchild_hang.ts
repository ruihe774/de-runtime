// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: a test hangs after starting a process
// that inherits the output pipes. With --timeout=2 the harness must give up
// after about 2 s, not wait for the `sleep` to end.

Deno.test("hangs with a child holding stdout", async () => {
  new Deno.Command("sleep", {
    args: ["29.517"],
    stdout: "inherit",
    stderr: "inherit",
  }).spawn();
  await new Promise(() => {});
});
