# De-runtime development guide

De-runtime is a fork of `denoland/deno` reduced to the core runtime (see README.md; release notes in CHANGES.md).
It has diverged from upstream on purpose (own CLI, no Node compat, AWS-LC-only crypto, vendored crates), so there is no
goal of staying mergeable. The `upstream` remote, if configured, points to `denoland/deno` and is a source to cherry-pick from.

## Layout

- `cli/` — the `de-runtime` binary (`run` and `eval` only): `flags.rs` (argument parsing), `loader.rs` (module loader +
  TS transpile), `worker.rs` (worker construction, event-loop driver), `remote.rs` (remote module fetch + on-disk cache),
  `import_permissions.rs` (`--allow-import` and dynamic-import read checks), `certs.rs` (root cert store from
  `--cert`), `wording.rs` (upstream's module-load error messages), `logger.rs`, `version.rs` (+ `build.rs`, `version.txt`),
  `test_ops.rs` (ops for the conformance harness, behind `--enable-testing-features-do-not-use`).
- `snapshot/` — build script producing the V8 startup snapshot.
- `runtime/` — `deno_runtime`: worker assembly, bootstrap JS (`runtime/js/`), permissions.
- `ext/` — extensions (Rust ops + JS). `ext/telemetry` is an inert stub kept for the crate/extension names.
- `libs/` — `deno_core` (`core`, `ops`, `serde_v8`, `deno_v8`, `maybe_sync`), `http_h1`, `inspector_server`.
- `vendor/` — registry crates that would otherwise come from Deno repositories (`deno_ast`, `deno_error`,
  `fastwebsockets`, `import_map`, ...) patched in through `[patch.crates-io]` in `Cargo.toml`; edit them here
  (the directory is excluded from the workspace).
- `docs/` — historical records of finished work (`go-aws-lc.md`, `no-node.md`, `cli-survey.md`,
  `smell-review.md`), `old-deps.py`, and the `check_extensions.py` invariant checker. They record what was done,
  not rules for current work: verify claims against the current tree, and do not cite a doc as authority for
  keeping code.
- `tests/smoke/` — end-to-end tests: `tests/smoke/run.sh [binary]`.
- `tests/unit`, `tests/testdata` — upstream conformance tests, kept unchanged (do not edit them; skip via a manifest).
  `tests/harness/` runs them: `tests/harness/run.sh [--filter=x] [files]` (needs `cargo build -p test_server`).
  Known failures and skipped files live in `tests/harness/expectations/unit.json` (each with a reason); the run
  fails on any new failure *and* on a listed test that now passes. Tests that need a missing capability (vsock loopback) are listed under `conditional` and skipped only when it is absent (probed by `tests/harness/probe_vsock.py`, needs `python3`). `--update-expectations` rewrites the list.
  A test whose result depends on a measurement near a threshold (heap growth ratio, timing) goes under `flaky` (same shape as `tests`):
  it may pass or fail and neither fails the run. Never use it for a deterministic failure; a test cannot be in both `tests` and `flaky`.
  A file also fails, unlistably, on `Deno.test.only`, a throwing `beforeAll`/`afterAll`, an uncaught error outside a test, and when
  `runner.ts` ends without its summary or with an exit code that does not match it; a `--filter` matching no test fails the run.
  `tests/harness/run.sh --selftest` checks all that against `tests/harness/fixtures/` (no server needed).
  `tests/util/vendor_std.py` regenerates the vendored `tests/util/std` and `import_map.json`.
- `tests/specs/` — the plain-`run` slice of upstream's spec tests (`run`, `permission`, `worker`, `serve`, `cert`), vendored
  unchanged by `tests/util/vendor_specs.py`. `tests/specs_runner/run.sh [--filter=x] [--skips]` runs the specs whose command is
  `run <flags cli/flags.rs accepts> <script>` (the rest is skipped with the reason "unsupported flag or feature: ...");
  known failures are in `tests/specs_runner/expectations.json` (same rules as the harness; `--update-expectations`).
  `eval` specs run too. Needs `cargo build -p test_server`; `run.sh --selftest` checks the `[WILDCARD]` matcher port and the
  runner (`selftest.js` on `tests/specs_runner/fixtures/`).
- `tests/pty_runner/` — PTY tests ported from upstream's `tests/integration/run_tests.rs` (`.with_pty(...)`: permission prompts,
  `prompt()`/`confirm()`, stdin), driven on a pseudo-terminal by `ptylib.py` (port of the unix side of `tests/util/lib/pty.rs`).
  `tests/pty_runner/run.sh [--filter=x]`; known failures in `tests/pty_runner/expectations.json` (same rules as the harness).
  `run.sh --selftest` checks the runner. Upstream's tests that need `repl` or Node APIs are not ported (see its README.md).
- All three runners fail when a filter matches nothing and take `--jobs=<n>` (an integer >= 1). A timeout kills the test
  process's whole process group (harness and specs share `tests/harness/common.js`), so a leftover child holding the
  output pipes cannot hang the run.
- `tests/wpt/` — web-platform-tests: `tests/wpt/run.sh setup|run|update` (needs `uv`; see `tests/wpt/README.md`). The suite in
  `tests/wpt/suite` is a pruned vendored copy (`tests/wpt/vendor_suite.py`), the results are checked against
  `tests/wpt/runner/expectations/`. Always use `run.sh`: it provides the `web-platform.test` host names without root.
- `tests/coverage/report.sh <suite> [binary]` — Rust source-based coverage. CI has no coverage job: `build-debug` builds with
  `RUSTC_WORKSPACE_WRAPPER=$PWD/tests/coverage/rustc-wrapper.sh` (the wrapper adds `-C instrument-coverage` and v0 mangling
  to workspace crates only; instrumenting registry crates made RSA keygen 10-25x slower. Don't set `RUSTFLAGS`: it replaces
  the rustflags of `.cargo/config.toml`, e.g. `--cfg tokio_unstable`), the smoke/harness/specs/wpt jobs run that binary with
  `LLVM_PROFILE_FILE=$PWD/target/profraw/%p-%m.profraw`, and `report.sh` (needs `rustup component add llvm-tools`) turns the
  profiles into `target/coverage/<suite>.lcov`, uploaded to Codecov with the suite as flag. `rust-tests` uses the same wrapper
  with `cargo test` and `report.sh rust [deps-directory]` (default `target/debug/deps`). `codecov.yml` carries `wpt` (PR-only)
  forward. Locally: build with that env var, run a suite with `LLVM_PROFILE_FILE` set, then `report.sh <suite>`. The runtime also has
  `--coverage[=<dir>]`/`DENO_COVERAGE_DIR` for V8 JS coverage of user scripts (not the baked-in `ext:` JS).
- `tools/` — JS/TS dev scripts, run with a plain `deno` (not de-runtime): `deno run -A --no-config tools/format.js [--check]`
  (dprint via `npm:dprint`, config `.dprint.json`: TypeScript and JSON only, `cargo fmt` owns Rust; excludes vendored/upstream-unchanged trees) and
  `deno run -A --no-config tools/lint.js` (`deno lint` plus `tools/lint_plugins/prefer_primordials.ts` for `ext/` and `runtime/`). Both are CI lint steps.
  The extension JS is written as an unindented `(function () { ... })()` (dprint `flatIife`): plain `deno fmt` would reindent it, don't use it.
- `.github/workflows/CI.yml` — Linux/Windows/macOS builds and tests (smoke, rust-tests, harness, specs, wpt), lint
  (`cargo fmt --check`, `cargo clippy --workspace -D warnings`, plus a non-blocking `docs/old-deps.py` report) and the
  `release` job.
- `--inspect*` start `libs/inspector_server` (`create_inspector_server` in `cli/worker.rs`); `MainWorker` registers with it.
  Web Workers reach the debugger through `WorkerConfig::main_inspector_session_tx`. Upstream's SIGUSR1 activation is left out.

## Commands

```bash
cargo check -p de-runtime       # fast compile check
cargo build -p de-runtime       # debug binary: target/debug/de-runtime
tests/smoke/run.sh              # smoke tests against the debug binary
cargo build -p test_server      # needed by the harness (not a default workspace member)
tests/harness/run.sh [--filter=x] [files]   # upstream unit tests
cargo fmt --all                 # see .rustfmt.toml
deno run -A --no-config tools/format.js     # format JS/TS (add --check to verify)
deno run -A --no-config tools/lint.js       # lint JS/TS
cargo clippy -p de-runtime
```

## Things to know

- Extension order is defined once, in `runtime/extension_list.rs` (`RuntimeExtensions` + `into_vec`). Adding/removing an
  extension means editing that file; the compiler then flags the four construction sites (`runtime/worker.rs`,
  `runtime/web_worker.rs`, `runtime/snapshot.rs`, `runtime/snapshot_info.rs`, which differ in `init`/`lazy_init` and
  arguments). Also update the lazily-initialised `args` list in `worker.rs` (same relative order as the `lazy_init`
  entries), the `deps` list in `runtime/shared.rs`, and the JS globals in `runtime/js/90_deno_ns.js` and `98_global_scope_*.js`.
- Extension JS is baked into the snapshot; rebuild after changing it.
- No Node compat (see `docs/no-node.md`) and one crypto provider, AWS-LC (see `docs/go-aws-lc.md`): do not
  reintroduce `node:`-dependent code or RustCrypto implementation crates.
- `deno_*` crate names are kept as they are.
- `cli/version.txt` is the Deno version the fork implements (`Deno.version.deno`, `Deno/x.y.z` user agent); the
  runtime's own version is `cli/Cargo.toml` (`<deno version>+post.<n>`).
- Toolchain is pinned in `rust-toolchain.toml`; `.cargo/config.toml` denies clippy warnings and sets
  `--cfg tokio_unstable`. New dependency versions must be at least 3 days old (`global-min-publish-age`).
- Releases: add a `## <version> - <date>` section to `CHANGES.md` (newest first); the CI `release` job publishes it
  as the notes of tag `v<version>`.
- Permission prompts: the runtime prompts (upstream's `TtyPrompter`) when stdin and stderr are terminals; otherwise a
  missing permission is denied. `--no-prompt`/`DENO_NO_PROMPT=1` turn it off. `--allow-import` is enforced by
  `cli/import_permissions.rs`. `tests/smoke/pty_run.py` drives prompts on a pty (answer after the prompt is displayed:
  the prompt flushes pending input).
- Module loading checks (`cli/import_permissions.rs`, `cli/loader.rs`) decide on `ModuleLoadOptions::importer`, a
  fork addition to `libs/core`: the real importing module. The `ModuleLoadReferrer`
  passed to `load` is source-mapped (a module's source map can claim any file) and only gives the position for messages.
- Add a smoke test in `tests/smoke/` for behaviour changes.
- Commit messages: imperative, descriptive subject. No force pushes.
