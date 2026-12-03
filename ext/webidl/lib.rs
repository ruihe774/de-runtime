// Copyright 2018-2026 the Deno authors. MIT license.

deno_core::extension!(
  deno_webidl,
  esm = ["ext:deno_webidl/00_webidl.js" = "00_webidl.ts"],
);
