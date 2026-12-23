# Decorator runtime helpers

Verbatim copies of `src/helpers/esm/*.js` from `@oxc-project/runtime` 0.164.0 (MIT, see `LICENSE`,
`LICENSE-esbuild` and `LICENSE-typescript`): the helpers oxc's standard-decorator lowering imports, and their dependencies. `../helpers.rs`
inlines them into the transpiled module, so no package is needed at run time. Copy them again from the matching
release when bumping oxc; a helper missing here fails the transpile with its name.

`tools/check_helpers.js` compares them with that package (fetched with `npm pack`; `--offline` checks only the
Cargo.toml pin and the list in `../helpers.rs`). Bump its `RUNTIME_VERSION` with oxc.
