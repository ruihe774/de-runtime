# specs_runner

Runs the part of upstream's `tests/specs` (the `__test__.jsonc` + `.out` specs) that applies to this runtime.
Upstream's Rust runner (`tests/specs/mod.rs`, `tests/util/lib`) is not ported; this is a small JS replacement.

```bash
cargo build -p de-runtime -p test_server
tests/specs_runner/run.sh                       # all
tests/specs_runner/run.sh --filter=run/error_   # by name substring
tests/specs_runner/run.sh --skips               # also list every skipped spec
tests/specs_runner/run.sh --show-known          # also print the diff of known failures
tests/specs_runner/run.sh --selftest            # unit tests of wildcard.js, then selftest.js (no server)
tests/util/vendor_specs.py [ref]                # re-vendor tests/specs
```

- `main.js` — collects the specs, decides which apply, runs them (one process per step, stdout and stderr on one pipe,
  ANSI stripped, like upstream), compares with `wildcard.js` and the exit code. Starts `test_server` (ports 4545, ...).
  A step runs in a process group of its own; its timeout kills the whole group, so a process the step started cannot
  keep the output pipe (and the wait) open. Server start, timeout and vsock probe are shared with the harness
  (`tests/harness/common.js`). The run also fails when a `--filter` matches no spec or when no spec ran at all;
  `--jobs` must be an integer >= 1.
- `selftest.js`, `fixtures/` — the runner's own tests (`--specs-dir`/`--expectations` point main.js at the fixtures):
  a timeout with a grandchild holding the pipe, `eval`/`-L` specs, an empty filter, a run with nothing to run, `--jobs`.
- `wildcard.js` — port of `tests/util/lib/wildcard.rs` (`[WILDCARD]`, `[WILDLINE]`, `[WILDCHAR(S)]`, `[UNORDERED_START]`,
  `[# comment]`), `wildcard_test.js` ports its unit tests.
- `expectations.json` — specs that run but fail, each with a reason. The run fails on a new failure and on a listed spec
  that passes. A reason starting with `flaky` lets the spec pass or fail. Reasons starting with `TODO` are not root-caused yet.
  `conditional` lists specs that need a capability (only `vsock`, probed once by `tests/harness/probe_vsock.py`, not by the
  runtime under test, so a vsock bug fails the specs instead of skipping them) and are skipped when the environment lacks it.

## What is skipped (never listed, computed each run)

A spec is skipped, reason `unsupported flag or feature: ...`, unless every step is `run <flags> <script>` or
`eval [-p] <flags> <code>` with flags `cli/flags.rs` accepts (`-L`/`--log-level`, `--coverage=<dir>`; the `--unstable-*`
names in `runtime/features/data.rs` minus `REMOVED_UNSTABLE`, the features `cli/flags.rs` rejects),
no `commandName`, `base`, `variants`, `repeat`; and its directory has no `npm:`/`jsr:`/`node:` specifier and no
`deno.json(c)`, `package.json`, `deno.lock`, `node_modules`. `--reload` is dropped from the command line instead
of skipping (every spec gets an empty module cache: `DE_RUNTIME_DIR` is a temp dir).
The summary prints the skip counts per reason; that is the list of what to implement next.

## Skipped permission specs

Of the `permission/` specs, those that need `node:` modules, subcommands (`cache`, `info`, ...), `deno.json` or `jsr:` are skipped.
The ones with a Deno-API equivalent are ported to `tests/smoke` (`fd_permissions.js`, `internal_ops_hidden.js`,
`perm_kill_self.js`, `unix_net_perm.js`, `deny_net_bind.js`, `worker_import_perm.js`, and `fd_chmod_chown.js` for
`node_fd_ops_fchmod_fchown`, whose ops are exposed as `Deno.x.symbols` methods of `Deno.FsFile`).
`node_dns_getservers_no_perms` has no equivalent: its op has no JS caller without `node:`.

## Differences from the Rust runner

`if` conditions are evaluated for the host (`Deno.build`), as upstream does. `WILDCHARS(n)` counts UTF-16 units. Stdin is `/dev/null` unless the step has `input`.
Default step timeout 120 s (upstream 300 s). `flaky` steps are retried up to 3 times (upstream: also on CI).
