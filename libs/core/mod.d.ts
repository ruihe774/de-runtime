// Copyright 2018-2026 the Deno authors. MIT license.

// `ext:core/mod.js`: what a runtime module imports for the runtime itself. In
// a script this is `__bootstrap` (see `de_transpile::transpile_ext_script`).

// deno-lint-ignore-file no-explicit-any

export { core, primordials } from "./core.d.ts";

/** Runtime-internal state shared by the extensions (`Deno[Deno.internal]`). */
export const internals: any;
