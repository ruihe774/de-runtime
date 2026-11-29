// Copyright 2018-2026 the Deno authors. MIT license.

// Fixture for the harness self-test: the process dies after the runner's
// summary (on exit), so its status does not match the summary.

Deno.test("passes", () => {});

globalThis.addEventListener("unload", () => {
  Deno.kill(Deno.pid, "SIGKILL");
});
