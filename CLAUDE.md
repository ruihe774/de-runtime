# de-runtime development guide

de-runtime is a fork of `denoland/deno` reduced to the core runtime (see README.md).
Remote `upstream` points to `denoland/deno`; the last merge base is `d196f635`.

## Layout

- `cli/` — the binary: `flags.rs` (argument parsing), `loader.rs` (module loader + TS transpile),
  `worker.rs` (main worker / Web Worker construction, event-loop driver).
- `snapshot/` — build script producing the V8 startup snapshot (`deno_snapshots`).
- `runtime/` — `deno_runtime`: worker assembly and bootstrap JS (`runtime/js/`), permissions
  (`runtime/permissions/`).
- `ext/` — extensions (Rust ops + JS). `libs/` — `deno_core` and friends.
- `tests/smoke/` — end-to-end tests: `tests/smoke/run.sh [binary]`.
- `tests/unit`, `tests/testdata` — upstream conformance tests, kept unchanged (do not edit them; skip via a manifest).
  `tests/harness/` runs them: `tests/harness/run.sh [--filter=x] [files]` (needs `cargo build -p test_server`).
  Known failures and skipped files live in `tests/harness/expectations/unit.json` (each with a reason); the run
  fails on any new failure *and* on a listed test that now passes. `--update-expectations` rewrites the list.
  `tests/util/vendor_std.py` regenerates the vendored `tests/util/std` and `import_map.json`.

## Commands

```bash
cargo check -p de-runtime              # fast compile check
cargo build -p de-runtime              # debug binary, target/debug/de-runtime
tests/smoke/run.sh                     # run the smoke tests against the debug binary
cargo build -p test_server             # the server tests/harness/run.sh starts (not a default member)
tests/harness/run.sh                   # upstream unit tests against the debug binary
cargo fmt --all                        # rustfmt (see .rustfmt.toml: 2-space indent, width 80)
cargo clippy -p de-runtime
```

## Things to know

- Adding/removing an extension touches several places that must stay in the same order:
  `runtime/worker.rs` (`common_extensions`, `lazy_init_extensions`), `runtime/web_worker.rs`,
  `runtime/snapshot.rs`, `runtime/snapshot_info.rs`, the `deps` list in `runtime/shared.rs`, and the JS
  globals in `runtime/js/90_deno_ns.js` / `98_global_scope_*.js`.
- JS in extensions is baked into the snapshot (`snapshot/build.rs`); rebuild after JS changes.
- No Node compat: do not reintroduce `node:`-dependent code in `ext/*` JS.
- The `deno_*` crate names are intentionally unchanged to keep merging from upstream feasible.
- Keep changes minimal and put a smoke test in `tests/smoke/` for behaviour changes.
- Commit messages: imperative, descriptive subject; no force pushes.
