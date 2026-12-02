// Copyright 2018-2026 the Deno authors. MIT license.

new Deno.Command("sleep", {
  args: ["29.518"],
  stdout: "inherit",
  stderr: "inherit",
})
  .spawn();
await new Promise(() => {});
