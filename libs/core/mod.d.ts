// Copyright 2018-2026 the Deno authors. MIT license.

// `ext:core/mod.js`: what a runtime module imports for the runtime itself.

// deno-lint-ignore-file no-explicit-any

import type {
  core as CoreNamespace,
  primordials as PrimordialsNamespace,
} from "./core.d.ts";

export const core: typeof CoreNamespace;
export const primordials: typeof PrimordialsNamespace;

/** Runtime-internal state shared by the extensions (`Deno[Deno.internal]`). */
export const internals: any;
