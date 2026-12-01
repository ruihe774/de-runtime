# Smell register — Phase 1 (first pass)

Branch `smell-review`, HEAD `0e221e7f86`, 2026-12-01. Evidence commands are in `phase1-evidence.md`.
Confidence: **provable** (mechanical evidence), **suspect** (needs one more check), **question** (design call).

## Findings

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| A1-01 | A1 unreachable weight | P1 | `ext/process/40_process.js:281-353,859-867`; `ext/process/lib.rs:336,1504` | Node-compat spawn surface is dead: `nodeSpawnChild`, `nodeSpawnSyncChild`, their export, and `op_node_spawn_child` (registered and implemented) have no caller outside the module. `kArgv0`/`kExtraStdio`/`kNeedsNpmProcessState` and `internals.getExtraPipeRids`/`kExtraStdio` were only for `ext/node` (removed). | `nodeSpawnChild` and `op_node_spawn_child` have exactly one use each: the definition and its own body (repo-wide `rg`, excl. `target`/`vendor`). `spawnChild` used by `Command.#spawn` is a different path and stays. | Delete both wrappers, the op registration/impl, and the node-only op fields/symbols; keep `spawnChildInner` for `Deno.Command`. Batch with smoke `command_*` tests. | provable |
| A1-02 | A1 unreachable weight | P1 | `ext/http/02_websocket.ts:148-215`; `ext/http/http_next.rs:1680` | The `else if (options.socket)` upgrade branch and `op_http_ws_create_from_stream_resource` (registered twice, implemented, imported) are a `node:http` handoff. No in-tree producer sets `options.socket`; `ext/node` is gone. | `rg 'options\.socket'` → definition only; `rg op_http_ws_create_from_stream_resource` → registrations + that one call. `Deno.serve` upgrades take the non-node branch. | Delete the branch and, if the op has no other caller, the op + both registrations. Verify `Deno.serve` upgrade and `Deno.upgradeWebSocket` smoke/specs. | provable for in-tree producers |
| A1-03 | A1 unreachable weight | P2 | `ext/http/lib.rs:1564-1594`; `ext/http/00_serve.ts:1549-1550` | Serve-kind notification machinery is dead: `SERVE_NOTIFIER` has no waiter, `serving_server_kind()` has no caller, and `op_http_notify_serving` is only ever called with kind `1`. Kinds `2`/`3` (`node-http`, `node-http2`) were for removed servers. | Repo-wide `rg` for `SERVE_NOTIFIER`/`serving_server_kind` finds only the definition and doc; `op_http_notify_serving(1)` is the only call. | Remove notifier + accessor + JS call, or keep only if a `serve` command is planned. | provable |
| A1-04 | A1 unreachable weight | P2 | `ext/fetch/26_fetch.js:199-208,468`; `ext/websocket/01_websocket.js:169-176` | Inspector network hooks read `internals.__inspectorNetwork`, but nothing in the tree writes it (the only writer was `ext/node/polyfills/inspector.js`). Per-request/lifecycle checks can never fire. | `rg __inspectorNetwork` → only these readers plus stale comments. | Remove the hooks and the stale `ext/node` comments. | provable |
| C3-01 | C3 flag surface | P2 | `cli/flags.rs:484-488`; `runtime/permissions/runtime_descriptor_parser.rs:83-94`; `runtime/permissions/lib.rs:2147-2152` | `--unstable-subdomain-wildcards` is accepted but cannot change behavior: the runtime descriptor parser unconditionally calls `NetDescriptor::parse_for_list` (`SubdomainWildcards::Enabled`). The flag only adds an id to the bootstrap tuple. | `parse_for_list` is the sole production path for `--allow-net`/`--allow-import` descriptors; `Enabled` is selected unconditionally there. | Either reject the flag (add to `REMOVED_UNSTABLE_FEATURES`) or gate `parse_for_list` on it. Decide which behavior the fork wants. | provable |
| C3-02 | C3 flag surface | P2/N | `cli/flags.rs:112-127,476-489` | Six more accepted unstable flags are no-ops: `broadcast-channel` (always exposed), `fs`/`process` (only unused `UNSTABLE_FEATURE_NAME` constants), `http`, `temporal`, `lazy-dynamic-imports` (loader is always lazy). This is inconsistent with the fork's policy of rejecting flags whose feature is absent. | No `check_or_exit`/gate for these names; `98_global_scope_shared.js:102` exposes `BroadcastChannel` unconditionally. | Keep as upstream-compat and record the decision, or reject them consistently. Do not leave the current silent middle. | provable |
| A1-05 | A1 unreachable weight | P2 | `ext/fs/lib.rs:26`; `ext/process/lib.rs:66` | `UNSTABLE_FEATURE_NAME` constants are defined and never read. | Repo-wide `rg UNSTABLE_FEATURE_NAME` → definitions only. | Remove with C3-02 decision. | provable |
| A2-01 | A2 semantic residue | P2 | `runtime/js/99_main.js:666-702,980-998` | `Deno.jupyter` is a getter that always throws "only available in `deno jupyter`"; `Deno.lint.runPlugin` throws "only available in `deno test`". Neither subcommand exists, and the message is wrong even for upstream. `Deno.test`/`Deno.bench` no-ops are a separate, defensible compatibility choice. | `cli/flags.rs` accepts only `run`/`eval`; `finalDenoNs` installs these entries. | Remove `jupyter` and `lint`; keep `test`/`bench` no-ops and say why in a comment, or remove them too and document the break. | provable |
| A1-06 | A1 unreachable weight | P2 | `runtime/js/98_global_scope_shared.js:341` | Empty `unstableForWindowOrWorkerGlobalScope[unstableIds.webgpu]` entry; `--unstable-webgpu` is rejected and `ext/webgpu` is gone. | Entry is `{}`; `webgpu` is in `REMOVED_UNSTABLE_FEATURES`. | Delete the entry. | provable |
| E3-01 | E3 stale references | P2 | `ext/*` (list in evidence) | Comments and doc-comments still describe removed `ext/node` paths (`node:fs` dup rationale, `node:http` upgrade, `node:inspector`, `ext/node` handoffs). They mislead future readers about why code exists. | Repo-wide `rg 'node:'`/`ext/node`; none of the referenced modules exist. | Update/remove while touching A1-01/02/04; do not do a standalone comment-only sweep first. | provable |
| B-01 | B1/A? fork marker | P2 | `ext/fetch/lib.rs:624,1542,1566` | Three `#[allow(clippy::result_large_err, reason = "TODO: investigate")]` are the only fork-authored debt markers in the tree. Blame: `4e672372ad` ("Fix clippy errors"), not an ancestor of `upstream/main`. They silence a lint without deciding anything. | `git blame` + `git merge-base --is-ancestor 4e672372ad upstream/main` → 1 (not upstream). All 320 other markers are upstream-inherited. | Investigate the size of the error type (likely `reqwest::Error`); shrink/box it or replace the reason with the real trade-off. | provable authorship |
| B5-01 | B5 vendor drift | N | `vendor/deno_unsync`, `vendor/deno_terminal` | Only local vendored edits: `deno_unsync` `TaskQueuePermitAcquireFuture<'_>` lifetime, and a `[lints.rust]` block in `deno_terminal`. Both warning fixes, committed in `7027e66ec2`. `deno_ast/LICENSE` differs only by CRLF→LF. No hidden code patches in the other six crates. | Registry-source diff per crate; commit log. | Record these two edits in a short vendor note (or a re-vendor checklist); no code change. | provable |
| D1-01 | D1 suppression | P2 | `tests/wpt/runner/expectations/{fetch,url,workers,websockets,webidl}.json` | 21 `"ignore": true` leaves are full skips with no recorded reason. The WPT schema has no reason field, and `wpt.ts` exempts `ignore` leaves from the stale/manifest check, so they are unreviewed by construction. | `rg '"ignore": true' … | wc -l` → 21 across 5 files; `tests/wpt/README.md` format section; `wpt.ts:457-463`. | Add a sidecar reason table (or annotate the JSON with a `_reasons` map if the runner tolerates it); review the 21 leaves once. | provable absence / suspect justification |
| D1-02 | D1 vague reason | P2 | `tests/specs_runner/expectations.json` → `run/inspector_ws_events::ws_events_enabled` | Reason is `"removed: inspector"`, but the inspector is included (`--inspect*`). The actual missing piece is an inspector WebSocket-events unstable feature that no code provides (the name appears only in the spec). A wrong reason hides what is missing. | `jq` reason; repo-wide search for `UNSTABLE_INSPECTOR_WS_EVENTS` finds only the spec. | Correct the reason to name the missing capability; confirm it in Phase 3. | suspect |
| D2-01 | D2/A6 skip granularity | P2 | `tests/harness/expectations/unit.json` → `tests["tests/unit/webcrypto_mldsa_test.ts"]` | 38 individual expected-failure entries for a file that only tests ML-DSA variants, which AWS-LC-only dropped. One `files` skip is the cheaper equivalent state. `webcrypto_test.ts`'s 69 entries are **not** reducible: that file mixes dropped and retained algorithms, so per-test entries preserve coverage of the retained ones. | `jq length` → 38 vs 69; `rg 'ML-DSA' tests/unit/webcrypto_mldsa_test.ts` shows no non-ML-DSA tests. | Move the ML-DSA file to the `files` skip list; note the lost tripwire if ML-DSA returns. | provable |

## Test expectations: why the 255 "class 3" entries are not findings

`tests/unit`, `tests/specs` and `tests/wpt/suite` are vendored upstream suites, kept unchanged by design
(`CLAUDE.md`: "do not edit them; skip via a manifest"). Listing deliberately-changed behavior in
`expectations/*.json` is therefore the designed mechanism, not editable-test debt. Expected-failure entries are
also tripwires: the runner fails if a listed test starts passing, so if the fork grows a removed capability the
entry surfaces immediately. The audit counted 255 entries for dropped crypto algorithms, Node compat, TypeScript
checking, `deno test`/`repl`, CommonJS, KV/tunnel/Web Storage, and similar. That whole class is **N (intended)**,
not 255 findings.

What is actionable from the audit is narrow:
- **D2-01**: one file-level skip replaces 38 redundant entries (ML-DSA-only file). `webcrypto_test.ts` is mixed
  and must stay per-test.
- **D1-01**: 21 WPT `ignore` leaves have no recorded justification; the schema cannot express one.
- **D1-02**: one reason is factually wrong (`inspector_ws_events`).
- **Class 2 (conditional misclassification): 0.** All four `conditional` entries genuinely use vsock.
- **Class 4 (stale/duplicate/shadowed): 0 provable.** All unit paths/names and specs names resolve; no duplicate keys.
- `permission/deny_run_binary_absolute_path` is a permanent binary-name mismatch (`deno` vs `de-runtime`). The
  test is vendored and cannot be edited; listing it is the only mechanism. **N**, not a defect.

## Clean results (not findings)

- **Flag ledger:** every `RunFlags` field is read outside `cli/flags.rs` (four via accessor or dot-access:
  `import_map`, `location`, `coverage_dir`, `inspect`). No parsed-but-ignored fields found.
- **Extension invariants:** pass. `review/smell/check_extensions.py` verifies struct↔`into_vec` set equality,
  all four construction sites, lazy-init/args order, and `shared.rs` deps-before-use.
- **No user-reachable panic found in Phase 1.** `runtime/transpile.rs:35` `panic!` runs only on build-time
  snapshot extension sources, not user modules; `runtime/worker.rs:280` `unimplemented!` is the library default
  callback, overridden by both CLI construction paths; `ext/websocket/stream.rs:195` is an H2 `poll_write_vectored`
  TODO that is documented as never called.
- **Error-hiding survey:** `let _ =`/`.ok()` sites in `cli/` and `runtime/ops` are cleanup, logging, or
  best-effort sends (full list in evidence). None is a demonstrated security/IO swallow. Phase 3 should still
  check permission-broker and remote-cache error paths by behavior, not by grep.

## Dependency reachability (A5)

391 manifest entries checked manually (cargo-machete/udeps unavailable). 10 candidates, 6 provable:

| Manifest | Dependency | Kind | Evidence | Conf |
|---|---|---|---|---|
| `ext/fs/Cargo.toml:28` | `filetime` | dep | repo search → manifest only | provable |
| `ext/net/Cargo.toml:26` | `log` | dep | no `log::`, `log!`, or `use log` in `ext/net` | provable |
| `ext/fetch/Cargo.toml:38` | `rustls-webpki` | dep | no `webpki` use in `ext/fetch`; `ext/tls`'s separate use is real | provable |
| `libs/core/Cargo.toml:66` | `deno_ast` | dev | only the manifest; no tests/benches reference | provable |
| `libs/core/Cargo.toml:71` | `unicycle` | dev | only the manifest | provable |
| `ext/tls/Cargo.toml:22` | `rustls-pki-types` | dep | only a docs URL at `tls_key.rs:52`; code uses `rustls::pki_types` | provable |

Suspect (verify before removal):

- `runtime/Cargo.toml:67` `sys_traits`: only comments in `runtime/worker.rs:641,644`; the real uses are in
  `runtime/permissions` (separate manifest). May exist for feature unification; `ext/process` already enables the
  features. Check `cargo tree -e features` first.
- `ext/fetch/Cargo.toml:52-53` `deno_web`, `deno_webidl` (dev) and `ext/web/Cargo.toml:35` `deno_webidl` (dev):
  identifiers appear only inside `deps = [ ... ]` in the extension macro, which `stringify!`s them; no path/import
  use. Suspect because proc-macro expansion requirements are easy to misread.

## Pending (not yet evidence-backed)

- Phase 2: unmarked divergence — fork edits to retained upstream files with no rationale comment.
- Phase 3: permission/loader behavioral review (`cli/import_permissions.rs`, `cli/loader.rs`, `cli/remote.rs`).
