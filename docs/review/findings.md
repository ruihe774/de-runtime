# Smell register — Phase 1 (first pass)

Branch `smell-review`, HEAD `0e221e7f86`, 2026-12-01. Evidence commands are in `phase1-evidence.md`.
Confidence: **provable** (mechanical evidence), **suspect** (needs one more check), **question** (design call).

## Findings

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| A1-01 | A1 unreachable weight | P1 | `ext/process/40_process.js:281-353,859-867`; `ext/process/lib.rs:336,1504` | Node-compat spawn surface is dead: `nodeSpawnChild`, `nodeSpawnSyncChild`, their export, and `op_node_spawn_child` (registered and implemented) have no caller outside the module. `kArgv0`/`kExtraStdio`/`kNeedsNpmProcessState` and `internals.getExtraPipeRids`/`kExtraStdio` were only for `ext/node` (removed). | `nodeSpawnChild` and `op_node_spawn_child` have exactly one use each: the definition and its own body (repo-wide `rg`, excl. `target`/`vendor`). `spawnChild` used by `Command.#spawn` is a different path and stays. | Delete both wrappers, the op registration/impl, and the node-only op fields/symbols; keep `spawnChildInner` for `Deno.Command`. Batch with smoke `command_*` tests. | provable |
| A1-02 | A1 unreachable weight | P1 | `ext/http/02_websocket.ts:148-215`; `ext/http/http_next.rs:1680` | The `else if (options.socket)` upgrade branch and `op_http_ws_create_from_stream_resource` (registered twice, implemented, imported) are a `node:http` handoff. No in-tree producer sets `options.socket`; `ext/node` is gone. | `rg 'options\.socket'` → definition only; `rg op_http_ws_create_from_stream_resource` → registrations + that one call. `Deno.serve` upgrades take the non-node branch. | Delete the branch and, if the op has no other caller, the op + both registrations. Verify `Deno.serve` upgrade and `Deno.upgradeWebSocket` smoke/specs. | provable for in-tree producers |
| A1-03 | A1 unreachable weight | P2 | `ext/http/lib.rs:1564-1594`; `ext/http/00_serve.ts:1549-1550` | Serve-kind notification machinery is dead: `SERVE_NOTIFIER` has no waiter, `serving_server_kind()` has no caller, and `op_http_notify_serving` is only ever called with kind `1`. Kinds `2`/`3` (`node-http`, `node-http2`) were for removed servers. | Repo-wide `rg` for `SERVE_NOTIFIER`/`serving_server_kind` finds only the definition and doc; `op_http_notify_serving(1)` is the only call. | Remove notifier + accessor + JS call, or keep only if a `serve` command is planned. | provable |
| A1-04 | A1 unreachable weight | Open (P2) | `ext/fetch/26_fetch.js:199-208,468`; `ext/websocket/01_websocket.js:169-176` | Inspector network hooks read `internals.__inspectorNetwork`, but nothing in the tree writes it (the only writer was `ext/node/polyfills/inspector.js`). Per-request/lifecycle checks can never fire. The emitters are the runtime half of CDP Network profiling; the missing producer is upstream's `ext/node/polyfills/inspector_network_bridge.js` plus `op_inspector_enabled`/`op_inspector_emit_protocol_event`. | `rg __inspectorNetwork` → only these readers plus stale comments. | Keep the hooks. Restore the producer in a kept extension (port the bridge + two ops, install from bootstrap) instead of deleting; deferred (open item). | provable |
| C3-01 | C3 flag surface | N | `cli/flags.rs:484-488`; `runtime/permissions/runtime_descriptor_parser.rs:83-94` | `--unstable-subdomain-wildcards` is accepted and cannot change behavior, but this is upstream parity: upstream 2.9.8 maps it to `None` in `libs/cli_parser/src/convert.rs:958` and also parses `--allow-net` with `NetDescriptor::parse_for_list` unconditionally (`cli/args/flags_net.rs:43`). The feature (wildcard parsing) is present. | Upstream source comparison; same unconditional `parse_for_list` in both trees. | Keep as a no-op. `--allow-net=*.example.com` works with or without it, exactly as upstream. | provable |
| C3-02 | C3 flag surface | N | `cli/flags.rs:112-127,476-489` | The six remaining accepted no-ops are also no-ops upstream: `libs/cli_parser/src/convert.rs` maps `broadcast-channel`, `fs`, `http`, `process`, and `temporal` to `None`. `lazy-dynamic-imports` has a real upstream setter, but de-runtime's loader always performs lazy dynamic imports, so the flag is redundant-but-harmless. Empirical check: `deno` 2.9.8 and `de-runtime eval` produce identical `typeof BroadcastChannel`, `typeof Temporal`, and `Deno` key sets with and without each flag. None of these features was removed. | `deno --version` → 2.9.8; per-flag eval comparison on both binaries; upstream `convert.rs:945-959`. | Keep all as no-ops. Removed-feature flags stay rejected via `REMOVED_UNSTABLE_FEATURES` (`ffi`, `kv`, `cron`, `webgpu`, ...). No `cli/flags.rs` change. | provable |
| A1-05 | A1 unreachable weight | N | `ext/fs/lib.rs:26`; `ext/process/lib.rs:66` | The `UNSTABLE_FEATURE_NAME` constants are definition-only in the fork, but upstream also defines them without a reader (upstream `ext/fs/lib.rs:26`, `ext/process/lib.rs:71`). Inherited upstream debt, not a fork-specific smell. | Upstream `git grep UNSTABLE_FEATURE_NAME` → definitions only in both trees. | Leave unless those crates are touched for another reason. | provable |
| A2-01 | A2 semantic residue | P2 | `runtime/js/99_main.js:666-702,980-998` | `Deno.jupyter` is a getter that always throws "only available in `deno jupyter`"; `Deno.lint.runPlugin` throws "only available in `deno test`". Neither subcommand exists, and the message is wrong even for upstream. `Deno.test`/`Deno.bench` no-ops are a separate, defensible compatibility choice. | `cli/flags.rs` accepts only `run`/`eval`; `finalDenoNs` installs these entries. | Remove `jupyter` and `lint`; keep `test`/`bench` no-ops and say why in a comment, or remove them too and document the break. | provable |
| A1-06 | A1 unreachable weight | P2 | `runtime/js/98_global_scope_shared.js:341` | Empty `unstableForWindowOrWorkerGlobalScope[unstableIds.webgpu]` entry; `--unstable-webgpu` is rejected and `ext/webgpu` is gone. | Entry is `{}`; `webgpu` is in `REMOVED_UNSTABLE_FEATURES`. | Resolved: entry removed; build + smoke pass. | provable |
| E3-01 | E3 stale references | N | `ext/*` (list in evidence) | Many remaining `node:`/`ext/node` references are functional (libs/core still understands `node:` specifiers in the module map and error formatting) or historical rationale in live code; only a few comments are outright stale. | Repo-wide `rg 'node:'`/`ext/node`; none of the referenced modules exist. | Skipped (2026-12-01): a standalone comment-only sweep is cosmetic churn; A1-04's comments stay with the restore item. | provable |
| B-01 | B1/A? fork marker | Open (low) | `ext/fetch/lib.rs:624,1542,1566` | Three `#[allow(clippy::result_large_err, reason = "TODO: investigate")]` are the only fork-authored debt markers in the tree. Blame: `4e672372ad` ("Fix clippy errors"), not an ancestor of `upstream/main`. They silence a lint without deciding anything. | `git blame` + `git merge-base --is-ancestor 4e672372ad upstream/main` → 1 (not upstream). All 320 other markers are upstream-inherited. | Deferred: the three allows follow the existing `reason = ...` pattern and were introduced with the Rust toolchain upgrade; revisit only if the error type matters. | provable authorship |
| B5-01 | B5 vendor drift | N | `vendor/deno_unsync`, `vendor/deno_terminal` | Only local vendored edits: `deno_unsync` `TaskQueuePermitAcquireFuture<'_>` lifetime, and a `[lints.rust]` block in `deno_terminal`. Both warning fixes, committed in `7027e66ec2`. `deno_ast/LICENSE` differs only by CRLF→LF. No hidden code patches in the other six crates. | Registry-source diff per crate; commit log. | Record these two edits in a short vendor note (or a re-vendor checklist); no code change. | provable |
| D1-01 | D1 suppression | N | `tests/wpt/runner/expectations/{fetch,url,workers,websockets,webidl}.json` | All 21 `"ignore": true` leaves have identical paths in `upstream/main`; the fork added none, so there is nothing fork-authored to justify. (Fork-added WPT `expectedFailures` are a different class: they still run, and the large sets are the dropped WebCrypto algorithms and the adapted-runner recording, explained at commit level.) | Semantic JSON diff of HEAD vs `upstream/main`: 7/7 (fetch), 3/3 (url), 7/7 (workers), 3/3 (websockets), 1/1 (webidl) ignore paths match exactly. | None; keep parity. No sidecar needed. | provable |
| D1-02 | D1 vague reason | P2 | `tests/specs_runner/expectations.json` → `run/inspector_ws_events::ws_events_enabled` | Reason was `"removed: inspector"`, but the inspector is included (`--inspect*`), and its env-gated WS-events endpoint is present (`libs/inspector_server/lib.rs:546`). The spec actually fails because it spawns `de-runtime run --watch a.ts`, and `--watch` is not accepted. | `jq` reason; `rg -- '--watch' cli/` → none; the spec's `main.ts` spawns with `--watch`. | Resolved: reason now names `--watch` (commit `f469b81caa`). | provable |
| D2-01 | D2/A6 skip granularity | P2 | `tests/harness/expectations/unit.json` → `tests["tests/unit/webcrypto_mldsa_test.ts"]` | 38 individual expected-failure entries for a file that only tests ML-DSA variants, which AWS-LC-only dropped. One `files` skip is the cheaper equivalent state. `webcrypto_test.ts`'s 69 entries are **not** reducible: that file mixes dropped and retained algorithms, so per-test entries preserve coverage of the retained ones. | `jq length` → 38 vs 69; `rg 'ML-DSA' tests/unit/webcrypto_mldsa_test.ts` shows no non-ML-DSA tests. | Resolved: moved to the `files` skip list (commit `f469b81caa`); the lost tripwire is accepted. | provable |

## Resolved in this pass (2026-12-01)

- **A1-01, A1-02, A2-01** — implemented and verified: the dead Node-compat spawn surface and the dead Node
  WebSocket upgrade branch are removed; `Deno.lint` and `Deno.jupyter` are deleted (the smoke suite now asserts
  their absence). `cargo fmt --check`, `cargo clippy -p de-runtime`, `cargo build -p de-runtime`, and
  `tests/smoke/run.sh` (145 passed, 0 failed) all pass.
- **A1-06** — removed the empty `unstableIds.webgpu` entry; build + smoke pass.
- **D2-01, D1-02** — the ML-DSA file is now a file-level skip, and the `inspector_ws_events` reason now names
  `--watch`. Committed in `f469b81caa`.
- **D1-01** — resolved as inherited: all 21 WPT `ignore` leaves have the same paths in `upstream/main`; the
  fork added none, so there is nothing fork-authored to justify.
- **A5 dependency rows** — all 10 candidates were removed; the build and all-targets checks pass. Committed in
  `ac9389ef84`.

## Test expectations: why the 255 "class 3" entries are not findings

`tests/unit`, `tests/specs` and `tests/wpt/suite` are vendored upstream suites, kept unchanged by design
(`CLAUDE.md`: "do not edit them; skip via a manifest"). Listing deliberately-changed behavior in
`expectations/*.json` is therefore the designed mechanism, not editable-test debt. Expected-failure entries are
also tripwires: the runner fails if a listed test starts passing, so if the fork grows a removed capability the
entry surfaces immediately. The audit counted 255 entries for dropped crypto algorithms, Node compat, TypeScript
checking, `deno test`/`repl`, CommonJS, KV/tunnel/Web Storage, and similar. That whole class is **N (intended)**,
not 255 findings.

What is actionable from the audit is narrow:
- **D2-01 (resolved)**: one file-level skip replaced 38 redundant entries (ML-DSA-only file). `webcrypto_test.ts`
  is mixed and stays per-test.
- **D1-01 (resolved)**: all 21 WPT `ignore` leaves are inherited unchanged from upstream; the fork added none.
- **D1-02 (resolved)**: the reason was factually wrong; it now names `--watch`.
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

391 manifest entries checked manually (cargo-machete/udeps unavailable). All 10 candidates were removed and
confirmed unused by build/check (commit `ac9389ef84`):

| Manifest | Dependency | Kind | Evidence | Conf |
|---|---|---|---|---|
| `ext/fs/Cargo.toml:28` | `filetime` | dep | repo search → manifest only | provable |
| `ext/net/Cargo.toml:26` | `log` | dep | no `log::`, `log!`, or `use log` in `ext/net` | provable |
| `ext/fetch/Cargo.toml:38` | `rustls-webpki` | dep | no `webpki` use in `ext/fetch`; `ext/tls`'s separate use is real | provable |
| `libs/core/Cargo.toml:66` | `deno_ast` | dev | only the manifest; no tests/benches reference | provable |
| `libs/core/Cargo.toml:71` | `unicycle` | dev | only the manifest | provable |
| `ext/tls/Cargo.toml:22` | `rustls-pki-types` | dep | only a docs URL at `tls_key.rs:52`; code uses `rustls::pki_types` | provable |

Confirmed by removal (were suspect):

- `runtime/Cargo.toml:67` `sys_traits`: only comments in `runtime/worker.rs:641,644`; the real uses are in
  `runtime/permissions` (separate manifest). The build and all-targets check pass without it; `ext/process` already
  enables the features, so feature unification is unaffected.
- `ext/fetch/Cargo.toml:52-53` `deno_web`, `deno_webidl` (dev) and `ext/web/Cargo.toml:35` `deno_webidl` (dev):
  identifiers appear only inside `deps = [ ... ]` in the extension macro, which `stringify!`s them; no path/import
  use. The all-targets checks compile the tests without them, so the macro does not need the crates.

## Settled decisions

- **Unstable flags (2026-12-01):** keep every accepted no-op flag whose feature is present —
  `broadcast-channel`, `fs`, `http`, `process`, `temporal`, `lazy-dynamic-imports`, `subdomain-wildcards`.
  Upstream deno 2.9.8 accepts them and they are no-ops there too (for `lazy-dynamic-imports`, the fork's loader
  already always does the lazy thing). Flags for features the fork actually removed are rejected through
  `REMOVED_UNSTABLE_FEATURES` (e.g. `ffi`, `kv`, `cron`, `webgpu`). No `cli/flags.rs` change.

## Open items

- **CDP Network profiling (A1-04, deferred):** keep the fetch/WebSocket emitters. Restore the producer rather than
  delete: port `inspector_network_bridge.js` and `op_inspector_enabled`/`op_inspector_emit_protocol_event` from
  upstream `ext/node`, register them, and install the bridge from the runtime bootstrap. The core inspector already
  has `broadcast_to_sessions` and the Network enable/body plumbing.
- **B-01 (deferred, low priority):** the three `clippy::result_large_err` allows follow the existing pattern and
  arrived with the Rust toolchain upgrade; leave them unless the error type becomes a problem.
- **E3-01 (skipped):** comment-only cleanup is cosmetic; many `node:` references are functional. Do not sweep.
- Phase 2: unmarked divergence — fork edits to retained upstream files with no rationale comment.
- Phase 3: permission/loader behavioral review (`cli/import_permissions.rs`, `cli/loader.rs`, `cli/remote.rs`).
