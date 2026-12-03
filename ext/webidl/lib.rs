// Copyright 2018-2026 the Deno authors. MIT license.

deno_core::extension!(deno_webidl, lazy_loaded_js = ["00_webidl.ts" with_specifier "ext:deno_webidl/00_webidl.js"],);
