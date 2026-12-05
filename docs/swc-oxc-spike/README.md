# Spike scripts for `docs/swc-oxc-spike.md`

Persistent scripts behind the swc-vs-oxc spike record in
`../swc-oxc-spike.md`. Generated artifacts (copied crates, `target/`,
transpiled outputs, browser profiles) are *not* committed — re-create them
with the commands below. Everything was run on 2026-12-01 (aarch64 Linux,
rustc 1.100.1, Node v24.22.3 via fnm, Bun 1.4.6, Chromium 156, Firefox 161).

The swc side (`bump-swc.py`, `compare/`, `only_swc/`) needs
`vendor/deno_ast`, which the `oxc` branch removed: check out `f32b1bf7a7`
or earlier to re-run it.

## Layout

- `bump-swc.py` — Spike A: copies `vendor/deno_ast` to a scratch dir, bumps
  its `swc_*`/`dprint-swc-ext` deps to latest, `cargo check --features transpiling`.
- `compare/` — Spike B: one crate implementing the three de-runtime call
  sites on both current swc (via `vendor/deno_ast`) and oxc 0.161, plus the
  benchmark. `Cargo.lock` is committed so the oxc/swc versions stay pinned;
  note the repo's `global-min-publish-age = "3 days"` may make cargo refuse
  to *re-resolve* oxc 0.161 before 2026-12-03.
- `only_swc/`, `only_oxc/` — minimal crates for the dependency-tree and
  clean-build numbers.
- `decorators/` — runtime decorator-support probes (`.mjs` sources;
  `expected/` holds the captured `probe2` outputs from the record).
- `babel-dec/transform.mjs` — transpiles a probe with Babel 7's
  `@babel/plugin-proposal-decorators` at a chosen proposal version
  (`2022-03` / `2023-11`), used as the reference for distinguishing them.

## Run

```bash
# Spike A (naive latest: 85 errors; aligned to dprint's generation: 57)
docs/swc-oxc-spike/bump-swc.py
docs/swc-oxc-spike/bump-swc.py --aligned

# Spike B: corpus, benchmark, dynamic-import finder, dump transpile outputs
cargo run --release --manifest-path docs/swc-oxc-spike/compare/Cargo.toml
cargo run --release --manifest-path docs/swc-oxc-spike/compare/Cargo.toml -- bench
cargo run --release --manifest-path docs/swc-oxc-spike/compare/Cargo.toml -- dyn
cargo run --release --manifest-path docs/swc-oxc-spike/compare/Cargo.toml -- dump
# then e.g. `target/debug/de-runtime run out_oxc.js` from compare/'s cwd

# Dependency trees / clean builds
cargo tree --prefix none --manifest-path docs/swc-oxc-spike/only_swc/Cargo.toml
cargo tree --prefix none --manifest-path docs/swc-oxc-spike/only_oxc/Cargo.toml

# Decorator runtime support (Node: SyntaxError; Bun: runs, transpiled)
node docs/swc-oxc-spike/decorators/std.mjs
~/.bun/bin/bun run docs/swc-oxc-spike/decorators/std.mjs
~/.bun/bin/bun run docs/swc-oxc-spike/decorators/bun_transform2.mjs
chromium --headless=new --disable-gpu --no-sandbox --dump-dom \
  file://$PWD/docs/swc-oxc-spike/decorators/page.html

# Which semantics: 2022-03 or 2023-11? (compare decorators/expected/)
npm --prefix docs/swc-oxc-spike/babel-dec install
for v in 2022-03 2023-11; do
  node docs/swc-oxc-spike/babel-dec/transform.mjs \
    docs/swc-oxc-spike/decorators/probe2.mjs $v /tmp/probe2-$v.mjs
  node /tmp/probe2-$v.mjs
done
~/.bun/bin/bun run docs/swc-oxc-spike/decorators/probe2.mjs
cp docs/swc-oxc-spike/decorators/probe2.mjs /tmp/probe2.ts
target/debug/de-runtime run /tmp/probe2.ts   # swc, for comparison
```
