// Copyright 2018-2026 the Deno authors. MIT license.

// umask_test.ts imports `node:process` only to call `process.umask()`, which
// has the same semantics as `Deno.umask()`. This stands in for it so the file
// runs; it means those tests exercise `Deno.umask`.

export default {
  umask: (mask?: number) => Deno.umask(mask),
};
