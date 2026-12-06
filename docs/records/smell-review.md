> Record of the smell review of the fork's own code, run on branch `smell-review` on 2026-12-01 and shipped in
> 2.9.8+post.3. It consolidates the review's scope, findings register and evidence log; the branch's commits are
> the implementation record. The extension-invariant checker written for the review is kept as
> [tools/check-extensions.py](../../tools/check-extensions.py) (then `docs/check_extensions.py`).

# Smell review

## Goal and method

The fork deletes most of Deno, so the question was not "is this good code" but "does this code still pay for
itself in the reduced build graph". A smell is code whose maintenance cost exceeds its value given that graph and
the fork's identity. Three gates: **reachable** (shipped path, test path, or documented future path), **owned**
(fork-added or fork-modified; verbatim upstream only if a fork change made it unreachable or wrong), and
**actionable** (a concrete cheaper state exists). Six triage questions: reachable? owned? encodes a removed
feature? duplicated fact? can it fail silently? cheaper equivalent state? If the last answer was no, it was a
note, not a finding.

Severity: **P0** correctness/security, **P1** fork liability (unreachable build weight, broken invariant,
unmarked divergence), **P2** maintainability, **N** intentional divergence worth recording only. Confidence:
**provable** (mechanical evidence), **suspect** (needs one more check), **question** (design call).

Baseline: branch `smell-review` at `0e221e7f86`, 243 commits ahead of `upstream/main`; the raw diff is
deletion-dominated (647k insertions / 1.4M deletions over 19k files), so it is a removal record, not a review
surface. Workspace members: `cli` (`de-runtime`), `snapshot`, `libs/ops/compile_test_runner`, `tests/util/server`;
default members `cli`, `snapshot`. Shipped entry points: `de-runtime run`, `de-runtime eval` (plus
`--help`/`--version`). Reviewed: `cli/`, `runtime/` (incl. `features`, `permissions`, `subprocess_windows`), 14
`ext/*`, `libs/{core,deno_v8,http_h1,inspector_server,maybe_sync,ops,serde_v8}`, `snapshot/`, 8 `vendor/*`
crates. Populations: fork-authored code, fork-modified upstream code, and retained-but-unreachable upstream code.

Out of scope: unedited `vendor/` crates and vendored test suites; the `oxc`/`deno_ast` migration surface; style
already gated by rustfmt/clippy; deliberate identity choices (`deno_*` names, no Node compat, AWS-LC only,
run/eval only). Verification gates for the fix batches: `cargo check -p de-runtime`, `cargo clippy -p de-runtime`,
`tests/smoke/run.sh`, and the affected harness/specs subsets. Deletions landed in isolated batches; no batch
mixed smell classes.

## Outcome

Phase 1 removed the dead Node-compat spawn and WebSocket surfaces, the unusable `Deno.lint`/`Deno.jupyter`
stubs, the empty WebGPU unstable entry, ten unused dependencies, and 38 redundant ML-DSA expectation entries.
Phase 2 found the production divergence: locale and log level were not wired into workers, the `deno serve`
execution surface and other removed-feature plumbing were still compiled, and several crypto/wasm details had
silently changed. Phase 3 reviewed the permission/loader decision path by probe and found no P0/P1 fork-specific
defect. Fixes landed in four batches plus two follow-ups; the remaining items are recorded under
[Open items](#open-items).

## Phase 1 — first pass

### Findings

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| A1-01 | A1 unreachable weight | P1 | `ext/process/40_process.js:281-353,859-867`; `ext/process/lib.rs:336,1504` | Node-compat spawn surface is dead: `nodeSpawnChild`, `nodeSpawnSyncChild`, their export, and `op_node_spawn_child` have no caller outside the module. `kArgv0`/`kExtraStdio`/`kNeedsNpmProcessState` and `internals.getExtraPipeRids`/`kExtraStdio` were only for `ext/node`. | `nodeSpawnChild` and `op_node_spawn_child` each have exactly one use: the definition and its own body. `spawnChild` used by `Command.#spawn` is a different path and stays. | Deleted both wrappers, the op, and the node-only fields/symbols; kept `spawnChildInner` for `Deno.Command`. | provable |
| A1-02 | A1 unreachable weight | P1 | `ext/http/02_websocket.ts:148-215`; `ext/http/http_next.rs:1680` | The `else if (options.socket)` upgrade branch and `op_http_ws_create_from_stream_resource` (registered twice, implemented, imported) are a `node:http` handoff. No in-tree producer sets `options.socket`. | `rg 'options\.socket'` → definition only; the op has registrations plus that one call. `Deno.serve` upgrades take the non-node branch. | Deleted the branch, op, and both registrations; verified `Deno.serve` upgrade and `Deno.upgradeWebSocket`. | provable for in-tree producers |
| A1-03 | A1 unreachable weight | P2 | `ext/http/lib.rs:1564-1594`; `ext/http/00_serve.ts:1549-1550` | Serve-kind notification machinery is dead: `SERVE_NOTIFIER` has no waiter, `serving_server_kind()` has no caller, and `op_http_notify_serving` is only ever called with kind `1`. Kinds `2`/`3` (`node-http`, `node-http2`) were for removed servers. | Repo-wide `rg` finds only the definition and doc; `op_http_notify_serving(1)` is the only call. | Not actioned; left in place. See [Open items](#open-items). | provable |
| A1-04 | A1 unreachable weight | P2 | `ext/fetch/26_fetch.js:199-208,468`; `ext/websocket/01_websocket.js:169-176` | Inspector network hooks read `internals.__inspectorNetwork`, but nothing writes it (the only writer was `ext/node/polyfills/inspector.js`). The emitters are the runtime half of CDP Network profiling; the missing producer is upstream's `inspector_network_bridge.js` plus `op_inspector_enabled`/`op_inspector_emit_protocol_event`. | `rg __inspectorNetwork` → only these readers plus stale comments. | Resolved: kept the hooks and restored the bridge in `deno_web`, shared by fetch and WebSocket; recording is enabled per inspector target. See [Fix batches](#fix-batches). | provable |
| C3-01 | C3 flag surface | N | `cli/flags.rs:484-488`; `runtime/permissions/runtime_descriptor_parser.rs:83-94` | `--unstable-subdomain-wildcards` is accepted and cannot change behavior, but this is upstream parity: upstream 2.9.8 maps it to `None` and parses `--allow-net` with `NetDescriptor::parse_for_list` unconditionally. The feature (wildcard parsing) is present. | Upstream source comparison; same unconditional `parse_for_list` in both trees. | Kept as a no-op. `--allow-net=*.example.com` works with or without it, exactly as upstream. | provable |
| C3-02 | C3 flag surface | N | `cli/flags.rs:112-127,476-489` | The six remaining accepted no-ops are also no-ops upstream: `broadcast-channel`, `fs`, `http`, `process`, `temporal` map to `None`; `lazy-dynamic-imports` has a real upstream setter, but de-runtime's loader always performs lazy dynamic imports. | `deno` 2.9.8 and `de-runtime eval` produce identical `typeof BroadcastChannel`, `typeof Temporal`, and `Deno` key sets with and without each flag. | Kept all as no-ops. Removed-feature flags stay rejected via `REMOVED_UNSTABLE_FEATURES`. No `cli/flags.rs` change. | provable |
| A1-05 | A1 unreachable weight | N | `ext/fs/lib.rs:26`; `ext/process/lib.rs:66` | The `UNSTABLE_FEATURE_NAME` constants are definition-only in the fork, but upstream also defines them without a reader. Inherited upstream debt, not a fork-specific smell. | Upstream `git grep UNSTABLE_FEATURE_NAME` → definitions only in both trees. | Left alone. | provable |
| A2-01 | A2 semantic residue | P2 | `runtime/js/99_main.js:666-702,980-998` | `Deno.jupyter` always throws "only available in `deno jupyter`"; `Deno.lint.runPlugin` throws "only available in `deno test`". Neither subcommand exists. `Deno.test`/`Deno.bench` no-ops are a separate, defensible compatibility choice. | `cli/flags.rs` accepts only `run`/`eval`; `finalDenoNs` installs these entries. | Deleted `jupyter` and `lint`; kept `test`/`bench` no-ops. Smoke now asserts the absence. | provable |
| A1-06 | A1 unreachable weight | P2 | `runtime/js/98_global_scope_shared.js:341` | Empty `unstableForWindowOrWorkerGlobalScope[unstableIds.webgpu]` entry; `--unstable-webgpu` is rejected and `ext/webgpu` is gone. | Entry is `{}`; `webgpu` is in `REMOVED_UNSTABLE_FEATURES`. | Removed the entry. | provable |
| E3-01 | E3 stale references | N | `ext/*` | Many remaining `node:`/`ext/node` references are functional (libs/core still understands `node:` specifiers in the module map and error formatting) or historical rationale in live code; only a few comments are outright stale. | Repo-wide `rg 'node:'`/`ext/node`; none of the referenced modules exist. | Skipped: a standalone comment-only sweep is cosmetic churn; A1-04's comments stay with the restore item. | provable |
| B-01 | B1/A? fork marker | low | `ext/fetch/lib.rs:624,1542,1566` | Three `#[allow(clippy::result_large_err, reason = "TODO: investigate")]` are the only fork-authored debt markers in the tree. Blame `4e672372ad` ("Fix clippy errors"), not an ancestor of `upstream/main`. | `git blame` + `git merge-base --is-ancestor` → not upstream. All 320 other markers are upstream-inherited. | Deferred: they follow the existing `reason = ...` pattern and arrived with the Rust toolchain upgrade. | provable authorship |
| B5-01 | B5 vendor drift | N | `vendor/deno_unsync`, `vendor/deno_terminal` | Only local vendored edits: `deno_unsync` `TaskQueuePermitAcquireFuture<'_>` lifetime, and a `[lints.rust]` block in `deno_terminal`. Both warning fixes, committed in `7027e66ec2`. `deno_ast/LICENSE` differs only by CRLF→LF. No hidden code patches in the other six crates. | Registry-source diff per crate; commit log. | Recorded here; no code change. | provable |
| D1-01 | D1 suppression | N | `tests/wpt/runner/expectations/{fetch,url,workers,websockets,webidl}.json` | All 21 `"ignore": true` leaves have identical paths in `upstream/main`; the fork added none. | Semantic JSON diff of HEAD vs `upstream/main`: 7/7, 3/3, 7/7, 3/3, 1/1 ignore paths match exactly. | None; keep parity. | provable |
| D1-02 | D1 vague reason | P2 | `tests/specs_runner/expectations.json` → `run/inspector_ws_events::ws_events_enabled` | Reason was `"removed: inspector"`, but the inspector is included and its env-gated WS-events endpoint is present. The spec actually fails because it spawns `de-runtime run --watch a.ts`, and `--watch` is not accepted. | `rg -- '--watch' cli/` → none; the spec's `main.ts` spawns with `--watch`. | Reason now names `--watch`. | provable |
| D2-01 | D2/A6 skip granularity | P2 | `tests/harness/expectations/unit.json` → `tests/unit/webcrypto_mldsa_test.ts` | 38 individual expected-failure entries for a file that only tests ML-DSA variants, which AWS-LC-only dropped. One `files` skip is the cheaper equivalent state. `webcrypto_test.ts`'s 69 entries are not reducible: that file mixes dropped and retained algorithms. | `jq length` → 38 vs 69; the ML-DSA file has no non-ML-DSA tests. | Moved to the `files` skip list; the lost tripwire is accepted. | provable |

Resolved in this pass:

- **A1-01, A1-02, A2-01** (`4fc8e20c75`): the dead Node-compat spawn surface and Node WebSocket upgrade branch
  are removed; `Deno.lint` and `Deno.jupyter` are deleted and the smoke suite asserts their absence.
- **A1-06** (`65ece39ce4`): the empty `unstableIds.webgpu` entry is removed.
- **D2-01, D1-02** (`0374b9525b`): the ML-DSA file is a file-level skip, and the `inspector_ws_events` reason
  names `--watch`.
- **A1-04** — restored CDP Network profiling with a private bridge shared by fetch and WebSocket. Recording
  requires a CLI inspector listener and `Network.enable` on the emitting target. The raw-CDP smoke test covers
  fetch body retrieval, WebSocket events, worker targets, and unchanged network permission checks.
- **A5 dependency rows** (`8242352604`): all ten candidates removed; build and all-targets checks pass.

### Test expectations: why the 255 "class 3" entries are not findings

`tests/unit`, `tests/specs` and `tests/wpt/suite` are vendored upstream suites, kept unchanged by design
(`CLAUDE.md`: "do not edit them; skip via a manifest"). Listing deliberately-changed behavior in
`expectations/*.json` is therefore the designed mechanism, not editable-test debt. Expected-failure entries are
also tripwires: the runner fails if a listed test starts passing, so if the fork grows a removed capability the
entry surfaces immediately. The audit counted 255 entries for dropped crypto algorithms, Node compat, TypeScript
checking, `deno test`/`repl`, CommonJS, KV/tunnel/Web Storage, and similar. That whole class is **N (intended)**,
not 255 findings.

What was actionable from the audit is narrow:

- **D2-01 (resolved)**: one file-level skip replaced 38 redundant entries (ML-DSA-only file).
  `webcrypto_test.ts` is mixed and stays per-test.
- **D1-01 (resolved)**: all 21 WPT `ignore` leaves are inherited unchanged from upstream; the fork added none.
- **D1-02 (resolved)**: the reason was factually wrong; it now names `--watch`.
- **Class 2 (conditional misclassification): 0.** All four `conditional` entries genuinely use vsock.
- **Class 4 (stale/duplicate/shadowed): 0 provable.** All unit paths/names and specs names resolve; no duplicate
  keys.
- `permission/deny_run_binary_absolute_path` is a permanent binary-name mismatch (`deno` vs `de-runtime`). The
  test is vendored and cannot be edited; listing it is the only mechanism. **N**, not a defect.

### Dependency reachability (A5)

391 manifest entries checked manually (cargo-machete/udeps unavailable). All ten candidates were removed and
confirmed unused by build/check (`8242352604`):

| Manifest | Dependency | Kind | Evidence |
|---|---|---|---|
| `ext/fs/Cargo.toml:28` | `filetime` | dep | repo search → manifest only |
| `ext/net/Cargo.toml:26` | `log` | dep | no `log::`, `log!`, or `use log` in `ext/net` |
| `ext/fetch/Cargo.toml:38` | `rustls-webpki` | dep | no `webpki` use in `ext/fetch`; `ext/tls`'s separate use is real |
| `libs/core/Cargo.toml:66` | `deno_ast` | dev | only the manifest; no tests/benches reference |
| `libs/core/Cargo.toml:71` | `unicycle` | dev | only the manifest |
| `ext/tls/Cargo.toml:22` | `rustls-pki-types` | dep | only a docs URL at `tls_key.rs:52`; code uses `rustls::pki_types` |

Confirmed by removal (were suspect):

- `runtime/Cargo.toml:67` `sys_traits`: only comments in `runtime/worker.rs:641,644`; the real uses are in
  `runtime/permissions` (separate manifest). The build and all-targets check pass without it; `ext/process`
  already enables the features, so feature unification is unaffected.
- `ext/fetch/Cargo.toml:52-53` `deno_web`, `deno_webidl` (dev) and `ext/web/Cargo.toml:35` `deno_webidl` (dev):
  identifiers appear only inside `deps = [ ... ]` in the extension macro, which `stringify!`s them; no
  path/import use. The all-targets checks compile the tests without them.

### Clean results (not findings)

- **Flag ledger:** every `RunFlags` field is read outside `cli/flags.rs` (four via accessor or dot-access:
  `import_map`, `location`, `coverage_dir`, `inspect`). No parsed-but-ignored fields found.
- **Extension invariants:** pass. [tools/check-extensions.py](../../tools/check-extensions.py) verifies struct↔`into_vec` set
  equality, all four construction sites, lazy-init/args order, and `shared.rs` deps-before-use.
- **No user-reachable panic found in Phase 1.** `runtime/transpile.rs:35` `panic!` runs only on build-time
  snapshot extension sources, not user modules; `runtime/worker.rs:280` `unimplemented!` is the library default
  callback, overridden by both CLI construction paths; `ext/websocket/stream.rs:195` is an H2
  `poll_write_vectored` TODO documented as never called.
- **Error-hiding survey:** `let _ =`/`.ok()` sites in `cli/` and `runtime/ops` are cleanup, logging, or
  best-effort sends. None is a demonstrated security/IO swallow. Phase 3 checked permission-broker and
  remote-cache error paths by behavior.

## Phase 2 — unmarked divergence

Population: retained upstream files modified by the fork,
`git diff --name-only --diff-filter=M upstream/main..HEAD -- cli runtime snapshot ext libs` (22 + 69 + 41
files). Three read-only agents; every material claim was re-checked against the tree. Most of the diff volume is
test-only additions or wholesale removal of dropped capabilities; the rows below are the production divergence.
"Commit-only" means the rationale exists in a commit message but not in the code.

### cli / runtime / snapshot

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| P2A-01 | A1 | P2 | `runtime/worker.rs:268,289` | `WorkerOptions.origin_storage_dir` has no reader; its only consumers were the removed webstorage/KV inits. | `rg -w origin_storage_dir runtime cli` → field + default only | Deleted the field and default line. | provable |
| P2A-02 | A1/B1a | P2 | `runtime/worker_bootstrap.rs:31-34,111-113,144-151,215-227`; `runtime/js/99_main.js:724-734,817-903` | The `deno serve` execution surface is unreachable: the CLI never sets `mode` (default `None`, discriminant 0), and the declarative-serve handler at `99_main.js:841` only installs for `Run`/`Serve`. There is no `serve` subcommand. | `rg` for the fields/variants; `cli/worker.rs:461-470` has no `mode`; `99_main.js:841` | Deleted serve fields/variants/branches and `executionModes`. The only observable loss is upstream's "detected export default { fetch }" hint, which points at a subcommand that does not exist. | provable |
| P2A-03 | A1 | N | `runtime/worker.rs:273,422-429,1063-1101`; `runtime/lib.rs:38-39` | `UnconfiguredRuntime` is never constructed in-repo; it is kept as public `deno_runtime` API. | References are definitions, the trait, and the `Option` branch; no CLI construction | Kept as the embedder API. | suspect (API decision) |
| P2A-04 | B1a | P2 | `cli/worker.rs:461-470`; `runtime/worker_bootstrap.rs:138` | The CLI `BootstrapOptions` literal omits `locale`, so `navigator.language`/`languages` are always `en`; deno 2.9.8 returns `en-US` under `LANG=en_US.UTF-8`. | `eval` on both binaries; upstream `cli/lib/worker.rs` sets `v8::icu::get_language_tag()` | Pass `v8::icu::get_language_tag()`, matching upstream. `include_icu_data` was only an override: V8's prebuilt archive ships its own ICU (`Intl` resolves `en-US` and formats `ja-JP`). | provable |
| P2A-05 | B1a | P2 | `cli/worker.rs:461-470`; `runtime/js/06_util.js:21` | `log_level` is omitted from the same literal, so `-L/--log-level` drives only the Rust `log` crate; JS debug logs never print (bootstrap default is `Info`). | `rg log_level cli/worker.rs` → nothing; `WorkerLogLevel` default `Info`; `06_util.js:21` reads the op | Pass `flags.log_level.map(Into::into).unwrap_or_default()`. | provable |
| P2A-06 | A5 | P2 | `runtime/Cargo.toml:20` | `hmr = ["transpile"]` is orphaned: no `cfg(feature = "hmr")` exists and nothing enables it. | `rg 'feature = "hmr"\|^hmr'` | Deleted the feature line. | provable |
| P2A-07 | B3 | N | `cli/worker.rs:240-246` | `FeatureChecker::set_exit_cb` re-implements the runtime's default exit message for upstream parity; rationale exists only in commit `289983b23b`. | `runtime/features/lib.rs:22-25` already exits 70 with the default message | Kept for parity. | provable |
| P2A-08 | B1b | N | `runtime/snapshot.rs:91-92`; `runtime/transpile.rs` | Snapshot source minification was deleted (`9fd766e1fd`); release-visible behavior is explained only by the commit. | commit | Recorded in `CHANGES.md`. | provable |
| P2A-09 | B1b | N | `runtime/js/11_workers.js:34-45,136-147` | The web-Worker option warning was reworked (`console.warn` → `core.print`, node advice dropped); commit-only rationale (`40e48e7fb2`). | commit + behavior check | Accepted. | provable |
| P2A-10 | A1 | P2 | `runtime/worker_bootstrap.rs:117,151`; `runtime/js/99_main.js:812,946-947,1015,1044-1045` | `disable_offscreen_canvas` is never set true and `OffscreenCanvas` was removed; double-dead switch. | `rg` for the flag and global | Deleted with P2A-02 (shared serialization tuple/index changes). | provable |
| P2A-11 | A4 | N | `runtime/web_worker.rs:92` | Rejected: the `ToV8` derive is required by `#[op2] fn op_worker_get_type` (`runtime/ops/web_worker.rs:121`), which returns `WorkerThreadType`; removing it does not compile. | Build failure when removed. | Kept the derive. | provable |

### ext

The `ext/` agent's P1 (P2B-01, Web Locks teardown) was rejected: upstream's constructor sets
`web_lock_client_id` only for `WorkerThreadType::Node`, and its `Drop` comment says classic/module workers keep
the lazily-assigned id and rely on the resource-drop backstop. The fork removed the `Node` variant
(`runtime/web_worker.rs:94-99`), so deleting `cleanup_locks_for_client_id` and the teardown is correct pruning.
The only residue is that `WebWorkerHandle::terminate_execution` (`runtime/web_worker.rs:289`) is now uncalled.

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| P2B-02 | A1/B3 | P2 | `ext/process/lib.rs:311-348,422-424,601-663,645-672,1119-1122,1215-1245`; `ext/process/40_process.js:200,210,490,500,587,589` | Node spawn plumbing outlived the deleted node ops: `allow_cwd_inherit` is `false` at all five Rust call sites (`true` existed only in `op_node_spawn_child`), `needs_npm_process_state`/`argv0` are hardcoded `false`/`undefined` at every JS site, and `get_npm_process_state`/`npm_process_state_tempfile`/`NPM_RESOLUTION_STATE_FD_ENV_VAR_NAME` exist only for the dead branch. This is why `deno_fs`/`tempfile` remain. | `rg`; upstream true sites are in `op_node_spawn_child` | Deleted the fields, the `allow_cwd_inherit` parameter/branch, the provider/tempfile, and the JS fields; simplified `compute_run_env`. Extends A1-01. | provable |
| P2B-03 | A1/E2 | P2 | `ext/crypto/encrypt.rs:27-33`; `decrypt.rs:31-41`; `import_key.rs:52-55` | Six error variants are definition-only after the AWS-LC rewrite (`InvalidIvLength`/`InvalidTagLength` ×2, `PublicKeyTooLong`/`PrivateKeyTooLong`). Two live messages contradict the code: IV "not equal to 12 or 16" and counter "32/64/128" while the code accepts any non-empty IV and 1..=128-bit counters. | Repo-wide `rg` → no uses; binary accepts the wider ranges | Deleted the six variants; deleted or rewrote the two messages. | provable |
| P2B-04 | B1b | P2 | `ext/crypto/subtle_encrypt.rs:492-499`; `subtle_decrypt.rs:430-438`; `subtle_crypto.rs:585-589` | AES-GCM policy changed silently: any non-empty IV and tag lengths `32/64/96/104/112/120/128` are accepted; upstream rejected IV lengths other than 12/16 and any tag length other than 128. `SubtleCrypto.supports` was changed to match. Rationale is commit-only (`51c71b06c2`, `07bed67490`). | Code + binary round-trips | Added a one-line rationale at the validation and `supports` sites. | provable |
| P2B-05 | B1a | P2 | `ext/crypto/lib.rs:305-306` | ECDSA signing failure maps to `CryptoError::InvalidKeyFormat` (type/TypeError), while both RSA paths map to `SigningError` (OperationError), which WebCrypto requires. | Code; `lib.rs:283,295` vs `:305` | Mapped the ECDSA failure to `SigningError`. | provable |
| P2B-06 | E3 | N | `ext/http/00_serve.ts:794-796`; `ext/crypto/subtle_crypto.rs:8` | `00_serve.ts` has an empty comment block describing the deleted Otel span copy; the `too_many_arguments` reason cites removed `decapsulateKey`. | `rg` for the named op/method | Comment-only; clean when the files are touched. Per E3-01, no sweep. | provable |
| P2B-07 | A4 | P2 | `ext/crypto/encrypt.rs:93-95`; `decrypt.rs:104-107`; `export_key.rs:229-232`; `digest.rs:49` | Unread `_length`/`_algorithm`/`_maybe_obj` parameters remain after the RustCrypto dispatch removal, and call sites still compute them. | Code | Dropped the parameters/locals and updated the call sites. | provable |
| P2B-08 | B1b | P2 | `ext/crypto/subtle_import_key.rs:338-342,1099-1103` | HMAC/RSA `importKey` now rejects any hash name `sha_from_name` does not know; upstream imported and failed later. No in-code comment; the check lives in the generate-key module. | Code + binary (`SHA3-256` → NotSupportedError) | Commented that this replaces the removed hash implementations. | provable |

### libs

| ID | Class | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|---|
| P2C-01 | B1b | P2 | `libs/core/modules/map.rs:1036-1050` vs `:1056-1062` | Static-import resolution errors always get a location from `source_offset_to_location`. For Wasm that offset is not a user position; the same function discards it 20 lines below ("not applicable to user code"). A 0-line wasm importing a missing bare specifier is reported at `2:35`. | Reproduced with a 34-byte, newline-free wasm; removal commit `107d4173fc` | Restored the `ModuleType::Wasm` guard (omit the position); verified by a manual wasm repro (the `deno_core` module tests have no wasm harness). | provable |
| P2C-02 | B1b | N | `libs/core/modules/map.rs:1039-1049` | Re-wrapping the error as `JsErrorBox::new(class, message)` discards the concrete error type and chain. The fork test documents the narrowing; production code has no marker. | `libs/core/modules/tests.rs:1926-1928`; CLI consumes class/message only | Accepted; documented by the fork test. | provable |
| P2C-03 | A4 | P2 | `libs/deno_v8/Cargo.toml:18,29`; `libs/deno_v8/lib.rs:3-7`; `libs/serde_v8/Cargo.toml:17`; `libs/serde_v8/utilities/Cargo.toml:13`; `libs/core/Cargo.toml:17` | The quickjs removal left a four-crate `v8` feature that selects the only remaining backend: only `deno_v8` references it, as a `compile_error!` plus `pub use rusty_v8::*`. | `rg 'feature = "v8"' libs --glob '*.rs'` → `deno_v8/lib.rs` only | Made `rusty_v8` non-optional and deleted the feature/compile_error/passthroughs. | provable |
| P2C-04 | A1/inherited | N | `libs/core/arena/shared_atomic_arena.rs` (`allocate_if_space`, `reserve_space`) | Missing `unlock` on both failure paths (upstream issue #37244). | Resolved: unlock before both early returns; two new capacity-one regressions pass. | Fixed locally; no cherry-pick. | provable |
| P2C-05 | A1/D1 | P2 | `libs/core/lib.rs:295-311` | `test_rebuild_async_stubs` silently returns when `deno` is not installed. CI installs no `deno`, so the async-stub freshness assertion can never fail in this repo. | `rg deno .github/workflows/CI.yml` → nothing; commit `8d4eb34fd0` added the `return` | Marked `#[ignore = "needs the deno CLI"]`. | provable |
| P2C-06 | B1b | P2 | `libs/ops/compile_test_runner/Cargo.toml:17-19` | The comment says `deno_core`'s default enables no engine backend, but its default is `["v8", ...]`; the real cause is the workspace dependency's `default-features = false`. | `libs/core/Cargo.toml:17` vs root `Cargo.toml:43` | Reworded the comment. | provable |
| P2C-07 | A4/N | N | `libs/deno_v8` (whole crate) | With one engine the facade is a rename shim: `pub use rusty_v8::*` plus feature passthroughs; no Rust code names `deno_v8` (it is the workspace `v8` alias). | `rg deno_v8` in Rust sources → none | Kept per the `deno_*` crate-name policy. | provable |

## Phase 3 — permission/loader behavior

No P0/P1 fork-specific defect. The decision path is correct: every load/redirect check reads
`ModuleLoadOptions::importer`, and the source-mapped `ModuleLoadReferrer` is used only for message text
(`cli/import_permissions.rs:31,145,173`; `cli/wording.rs`). `check_specifier` has exactly two call sites, both in
`import_permissions.rs`. Checked clean by probe and code path: `--allow-import` defaults and replacement, per-hop
redirect checks (including cached hops), cache key/SHA-256/size/hop validation, dynamic-import ordering before
cache lookup, TLS root handling, URL normalization, and denial propagation.

| ID | Sev | Location | Finding | Evidence | Action | Conf |
|---|---|---|---|---|---|---|
| P3-01 | N | `cli/loader.rs:235-264` (comment `:241-246`) | Source-map diagnostics read arbitrary `file:` sources without `--allow-read`: a remote module whose map names a local file can surface that file's content in the error output. Upstream does the same. The in-code comment is accurate for `source_map_source_exists`; the commit message's blanket "cannot probe the file system" is broader than the guarantee. | Code + probe on both binaries | No change for parity. | provable |
| P3-02 | N | `cli/loader.rs:156-160`; `cli/remote.rs:301-304` | The https→http prohibition applies to import edges, not redirect hops: an https module redirected to an http URL is fetched in plaintext if the http host is import-allowed. Upstream-identical. | Two-server probe; deny on an unlisted hop still enforced | Keep parity; revisit only if upstream tightens redirect schemes. | provable |
| P3-03 | N | `cli/import_permissions.rs:184-206,108-134` | The `analyzed` set is URL-scoped, so a remote module's computed import of a local file is allowed if any loaded module mentions that URL in a literal `import()` (even in a dead branch). Upstream preloads the same literal graph. | `main.ts` dead literal + remote computed import probe; deno 2.9.8 identical | No change for parity. | provable |

## Fix batches

- **Batch 1** (`a932e29027`): P2A-04 and P2A-05. `locale` and `log_level` are wired through `WorkerConfig` for
  the main worker and Web Workers; smoke asserts the main and worker locale.
- **Batch 2** (`85c3101824`): P2A-01, P2A-02, P2A-06, P2A-10, P2B-02, P2B-03, P2B-07, P2C-03, P2C-05,
  P2C-06. P2A-11 is rejected above.
- **Batch 3** (`c2ec2bf076`): P2C-01, P2B-05, P2B-04, P2B-08. P2C-01 is verified by a manual wasm repro.
- **Batch 4** (`fe5a251189`): record-only; see Kept / accepted below.
- **Post-batch** (`c4590e4a6b`): P2C-04 ArenaSharedAtomic lock leak fixed locally — unlock on both failure
  paths, with capacity-one regressions for `allocate_if_space` and `reserve_space` (upstream #37244). No
  cherry-pick.
- **Follow-up** (`8f95f36cf9`): the locale smoke assertion runs under a controlled `C` locale on Unix and
  checks its explicit ICU language tag; main/worker consistency checks are independent of
  `Intl.DateTimeFormat`'s normalized default locale. Windows keeps the environment-independent checks because
  ICU uses the OS locale there.

Verification at the time: `cargo fmt --check`, `cargo clippy -p de-runtime`, `cargo build -p de-runtime`, and
`tests/smoke/run.sh` passed (145 checks after the Phase 1 deletions, plus the new locale checks).

## Kept / accepted (N)

- **P2A-03 `UnconfiguredRuntime`:** keep as public `deno_runtime` API; it has no in-tree constructor.
- **P2A-07 `FeatureChecker::set_exit_cb`:** upstream-parity message; rationale in `289983b23b`. Keep.
- **P2A-08 snapshot source minification:** removed in `9fd766e1fd`; internal, so the commit reference is the
  record (no `CHANGES.md` entry at the time; there was no unreleased section).
- **P2A-09 worker-option warning rework:** commit `40e48e7fb2`; accept.
- **P2B-01 Web Locks teardown:** rejected as a finding. Upstream assigns `web_lock_client_id` only for
  `WorkerThreadType::Node`; classic/module workers rely on the resource-drop backstop. Residue:
  `WebWorkerHandle::terminate_execution` is now uncalled.
- **P2B-06 stale comments:** skip per E3-01 (comment-only); clean only when those files are touched.
- **P2C-02 error-type narrowing:** documented by the fork test; accept.
- **P2C-07 `deno_v8` facade:** keep per the `deno_*` crate-name policy.
- **P3-01..P3-03:** upstream-parity notes; no change.
- **C3-01, C3-02 unstable flags:** see below.

## Settled decisions

**Unstable flags (2026-12-01):** keep every accepted no-op flag whose feature is present —
`broadcast-channel`, `fs`, `http`, `process`, `temporal`, `lazy-dynamic-imports`, `subdomain-wildcards`.
Upstream deno 2.9.8 accepts them and they are no-ops there too (for `lazy-dynamic-imports`, the fork's loader
already always does the lazy thing). Flags for features the fork actually removed are rejected through
`REMOVED_UNSTABLE_FEATURES` (e.g. `ffi`, `kv`, `cron`, `webgpu`). No `cli/flags.rs` change.

Evidence: `deno --version` → 2.9.8; per-flag `eval` comparison on both binaries produced identical
`typeof BroadcastChannel`, `typeof Temporal`, and `Deno` key sets. Upstream `libs/cli_parser/src/convert.rs`
maps `broadcast-channel`, `fs`, `http`, `process`, `temporal`, and `subdomain-wildcards` to `None`;
`lazy-dynamic-imports` has a real setter (`convert.rs:924`). `UNSTABLE_FEATURE_NAME` in `ext/fs` and
`ext/process` is also unread upstream.

## Open items

- **A1-03 (not actioned):** the serve-kind notifier (`SERVE_NOTIFIER`, `serving_server_kind()`,
  `op_http_notify_serving`) is still present and still only ever called with kind `1`. Remove it if no `serve`
  command is planned.
- **B-01 (deferred, low priority):** the three `clippy::result_large_err` allows follow the existing pattern
  and arrived with the Rust toolchain upgrade; leave them unless the error type becomes a problem.
- **E3-01 (skipped):** comment-only cleanup is cosmetic; many `node:` references are functional. Do not sweep.
- **Follow-up (N):** after removing the Node cwd opt-out, `RunEnv.set_cwd_on_command` is always `true`; the
  `false` branch and its tests remain. Candidate for a later cleanup.

## Evidence appendix

### Baseline and tooling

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

Tools: `rg`, `jq`, `python3` 3.14. `cargo-machete`/`cargo-udeps` were not installed (manual dependency audit).

### Extension invariants

`python3 docs/check_extensions.py` (exit 0):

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

### Marker ownership

Raw counts (files with at least one match, excluding vendor/target/vendored tests): TODO/FIXME/HACK/XXX 127;
`#[allow(dead_code)]` 23; `todo!`/`unimplemented!` 11; `unsafe` blocks 111; `unwrap()`/`expect()` non-test 166;
`cfg(feature/any/all)` 42.

Attribution by blame (fork vs upstream-inherited):

```
marker              fork/upstream
TODO                3 / 233
FIXME               0 / 6
XXX                 0 / 4
#[allow(dead_code]  0 / 34
#[allow(unused      0 / 26
todo!               0 / 2
unimplemented!      0 / 15
TOTAL               3 / 320
```

The only three fork-authored markers are `ext/fetch/lib.rs:624,1542,1566`, blame `4e672372ad` ("Fix clippy
errors"), verified not an ancestor of `upstream/main`. 126 upstream-inherited markers sit in files the fork has
modified (now the fork's maintenance burden, but not evidence of a fork mistake).

### Vendored crates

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
`vendor/deno_unsync/src/sync/task_queue.rs:38` has `TaskQueuePermitAcquireFuture<'_>`;
`vendor/deno_terminal/Cargo.toml:37-38` has the lint block.

### Error-hiding survey (candidates, not findings)

`rg 'let _ =|\.ok\(\)\s*;|unwrap_or_default\(\)|unwrap_or\(|catch_unwind|todo!\(|unimplemented!\(' cli runtime/ops runtime/*.rs`

Notable hits, all judged non-findings in Phase 1:

- `runtime/worker.rs:280` `unimplemented!("web workers are not supported")` = `WorkerOptions::default()`;
  overridden at `cli/worker.rs:379,479`.
- `runtime/ops/worker_host.rs:278`, `runtime/ops/web_worker.rs:117` best-effort thread/send errors.
- `cli/remote.rs:197` temp-file cleanup; `cli/logger.rs:53-63` best-effort stderr/logger setup;
  `cli/main.rs:104` `install_default()` for the single TLS provider.
- `runtime/transpile.rs:35` panic only for build-time snapshot sources; not user-reachable.