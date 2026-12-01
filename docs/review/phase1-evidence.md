# Phase 1 evidence log

Branch `smell-review`, HEAD `0e221e7f86`. All commands run from the repo root.
Tools: `rg`, `jq`, `python3` 3.14. `cargo-machete` / `cargo-udeps` are not installed (manual dependency audit).

## Baseline

```
$ git branch --show-current
smell-review
$ cargo metadata --no-deps --format-version 1 | jq '.packages | length'
30
$ git rev-list --count upstream/main..HEAD
243
$ git diff --shortstat upstream/main..HEAD
19044 files changed, 647363 insertions(+), 1400028 deletions(-)
```

Workspace packages (30) include the 4 members plus path deps. Shipped binary: `cli` (`de-runtime`).

## Flag ledger

For each `RunFlags` field, search uses outside `cli/flags.rs`:

```
fields="entry script_args import_map allow_all permissions location certs
  unsafely_ignore_certificate_errors unstable v8_flags coverage_dir seed inspect
  inspect_brk inspect_wait inspect_publish_uid enable_testing_features log_level
  permission_flags_after_script eval"
for f in $fields; do rg -n "flags\.$f\b" cli --glob '!flags.rs'; done
```

All fields are used. Four look unused by that exact pattern but are read via the struct field itself or an accessor:
`import_map` (`cli/worker.rs:227`), `location` (`cli/worker.rs:232-233`), `coverage_dir`
(`cli/worker.rs:273-274`), `inspect` (`RunFlags::inspector_address`, `cli/worker.rs:412`).
No parsed-but-ignored flag.

## Extension invariants

`python3 review/smell/check_extensions.py` (exit 0):

```
PASS  struct fields are unique
PASS  into_vec covers struct exactly  (struct=22 vec=22 missing=[] extra=[])
PASS  snapshot.rs fills struct exactly
PASS  snapshot_info.rs fills struct exactly
PASS  worker.rs fills struct exactly
PASS  web_worker.rs fills struct exactly
PASS  lazy_init fields match lazy_init_extensions order
PASS  shared.rs deps exist in into_vec
PASS  shared.rs deps precede runtime
```

The checker parses top-level fields with brace-depth tracking; an earlier regex version false-failed on nested
`deno_fetch::Options { user_agent: ... }` fields and was fixed before use.

## Dead-path evidence (A1 items)

```
$ rg -n 'nodeSpawnChild|nodeSpawnSyncChild|op_node_spawn_child' . --glob '!target/**' --glob '!vendor/**'
ext/process/lib.rs:336    op_node_spawn_child,
ext/process/lib.rs:1504   fn op_node_spawn_child(
ext/process/40_process.js:281  function nodeSpawnChild(
ext/process/40_process.js:298    const child = op_node_spawn_child({
ext/process/40_process.js:353  function nodeSpawnSyncChild(
ext/process/40_process.js:866/867 exports
```

```
$ rg -n 'options\.socket' ext runtime cli
(no producer; only the reader in ext/http/02_websocket.ts)
$ rg -n 'op_http_ws_create_from_stream_resource' .
ext/http/http_next.rs:1680 (fn), ext/http/lib.rs:236/298 (registration),
ext/http/02_websocket.ts:7/200 (the dead branch)
```

```
$ rg -n 'SERVE_NOTIFIER|serving_server_kind|op_http_notify_serving' .
ext/http/lib.rs:1565/1575/1585 (definition), ext/http/00_serve.ts:1550 (only call, kind 1)
```

```
$ rg -n '__inspectorNetwork' .
ext/websocket/01_websocket.js:170/176 (comment + reader)
ext/fetch/26_fetch.js:203/208 (comment + reader)
```

## Unstable-flag evidence (C3 items)

```
$ rg -n 'UNSTABLE_FEATURE_NAME|check_or_exit\(' ext/fs ext/http ext/process
ext/process/lib.rs:66  pub const UNSTABLE_FEATURE_NAME: &str = "process";   (never read)
ext/fs/lib.rs:26       pub const UNSTABLE_FEATURE_NAME: &str = "fs";        (never read)
```

```
$ rg -n 'SubdomainWildcards::Enabled|parse_for_list' runtime/permissions
runtime/permissions/runtime_descriptor_parser.rs:86  NetDescriptor::parse_for_list(text)   (unconditional)
runtime/permissions/lib.rs:2147  pub fn parse_for_list(...) -> ... parse_inner(..., Enabled)
```

`--unstable-subdomain-wildcards` is accepted by `unstable_feature()` (`cli/flags.rs:484-488`) because the name
exists in `deno_runtime::UNSTABLE_FEATURES`, but nothing branches on it.

## Marker ownership

Raw counts (files with at least one match; `rg -c ... | wc -l`, excluding vendor/target/vendored tests):

```
TODO/FIXME/HACK/XXX files: 127
#[allow(dead_code)] files: 23
todo!/unimplemented! files: 11
unsafe blocks files: 111
unwrap()/expect() non-test files: 166
cfg(feature/any/all) files: 42
```

Attribution by blame (fork vs upstream-inherited):

```
marker              fork/upstream
TODO                3 / 233
FIXME               0 / 6
XXX                 0 / 4
#[allow(dead_code]  0 / 34
#[allow(unused     0 / 26
todo!               0 / 2
unimplemented!      0 / 15
TOTAL               3 / 320
```

The only 3 fork-authored markers are `ext/fetch/lib.rs:624,1542,1566`, blame `4e672372ad` ("Fix clippy errors"),
verified not an ancestor of `upstream/main`. 126 upstream-inherited markers sit in files the fork has modified
(now the fork's maintenance burden, but not evidence of a fork mistake).

## Vendored crates (agent audit, spot-checked)

| crate | version | files differing | nature |
|---|---|---|---|
| deno_ast | 0.53.3 | LICENSE | CRLF→LF only |
| deno_error | 0.7.3 | none | — |
| deno_error_macro | 0.7.3 | none | — |
| deno_media_type | 0.4.0 | none | — |
| deno_native_certs | 0.3.1 | none | — |
| deno_path_util | 0.6.4 | none | — |
| deno_terminal | 0.2.3 | Cargo.toml | added `[lints.rust] unexpected_cfgs` |
| deno_unsync | 0.4.4 | task_queue.rs, task.rs | explicit lifetime (`<'_>`); task.rs CRLF only |

Both edits are in `7027e66ec2` ("Fix warnings in vendored deno_terminal and deno_unsync"). Spot-checked:
`vendor/deno_unsync/src/sync/task_queue.rs:38` has `TaskQueuePermitAcquireFuture<'_>`; `vendor/deno_terminal/Cargo.toml:37-38`
has the lint block.

## Error-hiding survey (candidates, not findings)

`rg 'let _ =|\.ok\(\)\s*;|unwrap_or_default\(\)|unwrap_or\(|catch_unwind|todo!\(|unimplemented!\(' cli runtime/ops runtime/*.rs`

Notable hits, all judged non-findings in Phase 1:
- `runtime/worker.rs:280` `unimplemented!("web workers are not supported")` = `WorkerOptions::default()`;
  overridden at `cli/worker.rs:379,479`.
- `runtime/ops/worker_host.rs:278`, `runtime/ops/web_worker.rs:117` best-effort thread/send errors.
- `cli/remote.rs:197` temp-file cleanup; `cli/logger.rs:53-63` best-effort stderr/logger setup;
  `cli/main.rs:104` `install_default()` for the single TLS provider.
- `runtime/transpile.rs:35` panic only for build-time snapshot sources; not user-reachable.

## Unstable flag settlement (upstream deno 2.9.8)

```
$ deno --version
deno 2.9.8 (stable, release, aarch64-unknown-linux-gnu)
v8 15.0.245.2-rusty

$ probe='console.log(typeof BroadcastChannel, typeof Temporal, Object.keys(Deno).sort().join(","))'
$ deno eval "$probe"
function object ChildProcess,Command,FsFile,HttpClient,...
$ for f in broadcast-channel fs http process temporal lazy-dynamic-imports subdomain-wildcards; do
    deno eval --unstable-$f "$probe" | cmp against baseline
  done
all identical

$ ./target/debug/de-runtime eval "$probe"
function object ChildProcess,Command,FsFile,HttpClient,...
$ (same per-flag loop)
all identical
```

Upstream source (`upstream/main`):

```
libs/cli_parser/src/convert.rs:958  ("unstable-subdomain-wildcards", None),
libs/cli_parser/src/convert.rs:945  ("unstable-broadcast-channel", None),
libs/cli_parser/src/convert.rs:949  ("unstable-fs", None),
libs/cli_parser/src/convert.rs:950  ("unstable-http", None),
libs/cli_parser/src/convert.rs:957  ("unstable-process", None),
libs/cli_parser/src/convert.rs:959  ("unstable-temporal", None),
libs/cli_parser/src/convert.rs:924  ("unstable-lazy-dynamic-imports", Some(...))
cli/args/flags_net.rs:43            NetDescriptor::parse_for_list(&host_and_port)   (unconditional)
```

`lazy-dynamic-imports` is the only one with a real upstream setter; the fork's loader is always lazy, so the
flag is redundant but harmless. All seven features are present in de-runtime, so the removal rule does not
apply to them. `UNSTABLE_FEATURE_NAME` in `ext/fs` and `ext/process` is also unread upstream.

## Pending

- Expectations audit (agent running).
- Dependency reachability (agent running).
- Phase 2 unmarked-divergence triage.
- Phase 3 permission/loader behavioral review.
