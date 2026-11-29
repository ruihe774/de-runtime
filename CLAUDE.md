# De-runtime development guide

De-runtime is a fork of `denoland/deno` reduced to the core runtime (see README.md).
The `upstream` remote, if configured, points to `denoland/deno`.

## Layout

- `cli/` — the binary: `flags.rs` (argument parsing), `loader.rs` (module loader + TS transpile),
  `worker.rs` (worker construction, event-loop driver).
- `snapshot/` — build script producing the V8 startup snapshot.
- `runtime/` — `deno_runtime`: worker assembly, bootstrap JS (`runtime/js/`), permissions.
- `ext/` — extensions (Rust ops + JS). `libs/` — `deno_core` and friends.
- `tests/smoke/` — end-to-end tests: `tests/smoke/run.sh [binary]`.
- `tests/unit`, `tests/testdata` — upstream conformance tests, kept unchanged (do not edit them; skip via a manifest).
  `tests/harness/` runs them: `tests/harness/run.sh [--filter=x] [files]` (needs `cargo build -p test_server`).
  Known failures and skipped files live in `tests/harness/expectations/unit.json` (each with a reason); the run
  fails on any new failure *and* on a listed test that now passes. Tests that need a missing capability (vsock loopback) are listed under `conditional` and skipped only when it is absent. `--update-expectations` rewrites the list.
  `tests/util/vendor_std.py` regenerates the vendored `tests/util/std` and `import_map.json`.
- `tests/specs/` — the plain-`run` slice of upstream's spec tests (`run`, `permission`, `worker`, `serve`, `cert`), vendored
  unchanged by `tests/util/vendor_specs.py`. `tests/specs_runner/run.sh [--filter=x] [--skips]` runs the specs whose command is
  `run <flags cli/flags.rs accepts> <script>` (the rest is skipped with the reason "unsupported flag or feature: ...");
  known failures are in `tests/specs_runner/expectations.json` (same rules as the harness; `--update-expectations`).
  Needs `cargo build -p test_server`; `run.sh --selftest` checks the `[WILDCARD]` matcher port.
- `tests/wpt/` — web-platform-tests: `tests/wpt/run.sh setup|run|update` (needs `uv`; see `tests/wpt/README.md`). The suite in
  `tests/wpt/suite` is a pruned vendored copy (`tests/wpt/vendor_suite.py`), the results are checked against
  `tests/wpt/runner/expectations/`. Always use `run.sh`: it provides the `web-platform.test` host names without root.
- `tests/coverage/report.sh <suite> [binary]` — Rust source-based coverage. CI has no coverage job: `build-debug` builds with
  `RUSTFLAGS="-C instrument-coverage -C symbol-mangling-version=v0"`, the smoke/harness/specs/wpt jobs run that binary with
  `LLVM_PROFILE_FILE=$PWD/target/profraw/%p-%m.profraw`, and `report.sh` (needs `rustup component add llvm-tools`) turns the
  profiles into `target/coverage/<suite>.lcov`, uploaded to Codecov with the suite as flag. `rust-tests` uses `cargo llvm-cov`
  (target dir `target/llvm-cov-target`). `codecov.yml` carries `wpt` (PR-only) forward. Locally: build with those RUSTFLAGS, run a
  suite with `LLVM_PROFILE_FILE` set, then `report.sh <suite>`. The runtime also has
  `--coverage=<dir>`/`NODE_V8_COVERAGE` for V8 JS coverage of user scripts (not the baked-in `ext:` JS).

## Commands

```bash
cargo check -p de-runtime       # fast compile check
cargo build -p de-runtime       # debug binary: target/debug/de-runtime
tests/smoke/run.sh              # smoke tests against the debug binary
cargo build -p test_server      # needed by the harness (not a default workspace member)
tests/harness/run.sh [--filter=x] [files]   # upstream unit tests
cargo fmt --all                 # see .rustfmt.toml
cargo clippy -p de-runtime
```

## Things to know

- Adding/removing an extension touches several lists that must stay in the same order:
  `runtime/worker.rs`, `runtime/web_worker.rs`, `runtime/snapshot.rs`, `runtime/snapshot_info.rs`,
  the `deps` list in `runtime/shared.rs`, and the JS globals in `runtime/js/90_deno_ns.js` and
  `98_global_scope_*.js`.
- Extension JS is baked into the snapshot; rebuild after changing it.
- No Node compat: do not reintroduce `node:`-dependent code in `ext/*`.
- `deno_*` crate names stay unchanged so upstream changes remain mergeable.
- `cli/version.txt` is the Deno version the fork implements (`Deno.version.deno`, `Deno/x.y.z` user agent). Update it
  with every merge from upstream (it is the `version.txt` upstream keeps in `cli/lib/`).
- Keep changes minimal; add a smoke test in `tests/smoke/` for behaviour changes.
- Commit messages: imperative, descriptive subject. No force pushes.

## Pending work

- Conformance: enforce `sanitizeOps`/`sanitizeResources` in `tests/harness/runner.ts` (currently accepted and ignored;
  port `cli/tools/test/sanitizers.rs`), the `websocketWriteLock` race, and `fetch/api/abort/keepalive.html` (aborting a
  fetch whose `Response` was dropped does not close the connection after GC; the abort signal's dependent signal is collected).
- Remove the inert Deploy tunnel (`ext/net/tunnel.rs`, `deno_tunnel`) (OpenTelemetry is now an inert stub: `ext/telemetry` keeps the crate/extension names and no-op JS so `ext/http`/`ext/fetch` stay mergeable).
- Single-source the four duplicated extension lists (`runtime/{worker,web_worker,snapshot,snapshot_info}.rs`).
- Permission prompts and `--allow-import` enforcement in the loader.
