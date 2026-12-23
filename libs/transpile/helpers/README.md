# Decorator runtime helpers

Verbatim copies of `src/helpers/esm/*.js` from `@oxc-project/runtime` 0.164.0 (MIT, see `LICENSE` and
`LICENSE-esbuild`): the helpers oxc's standard-decorator lowering imports, and their dependencies. `../helpers.rs`
inlines them into the transpiled module, so no package is needed at run time. Copy them again from the matching
release when bumping oxc; a helper missing here fails the transpile with its name.
