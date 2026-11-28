> **Historical document.** Written during the spike phase, before this repository existed. Paths such as
> `spikes-nv/`, `deno-nonode-v8/` and the branch names refer to throw-away spike workspaces; the result of
> the spikes is this repository (`demin` became `cli/`; see the README for the current state). The spike
> branches are kept as `spike/*` in git for reference.

# Can an essential subset of Deno be maintained? — survey and spikes

Snapshot studied: `denoland/deno` @ `d196f635` (2026-11-28, Deno 2.9.8, `deno_core` 0.413, `deno_runtime` 0.268).
Context: the Deno team is joining Cloudflare, will keep releasing the runtime for one year, then stop; Deno stays open source; **rusty_v8 keeps being supported** (<https://deno.com/blog/cloudflare>).

## TL;DR

**Yes, it is feasible, and cheaper than expected.** The monorepo is already layered so that the "core JS runtime" can be cut out by *deleting* code, not rewriting it.

| Result | Evidence |
|---|---|
| A pruned runtime (no cloud, no exotic exts, **no Node compat**) builds and passes smoke tests | spike branches below; ~5k LOC deleted from `runtime/`, `ext/*` and JS bootstrap, ~215k LOC of `ext/node` + resolvers no longer compiled |
| A ~230-line `run`-only CLI on top of it runs TS/TSX/JSX, `https://` imports (cached), `data:` URLs, import maps, JSON imports, Web Workers (incl. TS workers), `Deno.serve`, fetch, WebSocket, `Deno.Command`, WebCrypto, streams, timers | `spikes-nv/s3-demin` |
| The snapshot pipeline works on the pruned runtime | startup **~10 ms**, same as stock `deno` (without a snapshot it is ~100 ms) |
| It builds against **rusty_v8 152.2.0** (the repo pins 150.4) with a ~30-line patch | branch `nonode-v8` |
| Everything is pulled from crates.io or the monorepo, **no git deps** | `Cargo.lock` has 1025 crates.io + 81 path packages |

Numbers (release, linux-aarch64, my profile: opt-level 2, thin LTO, stripped — Deno's own profile is opt-level `z`, so absolute sizes are not comparable to the shipped `deno`):

| Build | Crates (normal+build) | Binary | Startup (hello.js) |
|---|---:|---:|---:|
| stock `deno` 2.9.8 (shipped) | 854 | 85.6 MB | ~10 ms, 42 MB RSS |
| full `deno_runtime`, no snapshot (harness) | 668 (normal only) | 101.8 MB | ~100 ms |
| bare `deno_core` + V8 only | ~126 normal | 49.3 MB (≈ V8) | – |
| pruned (no cloud/exotic), no node | 508 (normal) | – | – |
| **`demin`: pruned + no node + TS loader + snapshot** | **544** (incl. `deno_ast`/swc, reqwest) | **83.7 MB** | **~10 ms, 41 MB RSS** |

V8 itself is ~49 MB of any build; the Deno layer on top is ~35 MB.

Caveat: this is a spike, **not a verified product**. I did not run Deno's WPT / `tests/unit` suites (they need the full `deno test` CLI), so behavioural parity is only smoke-tested (scripts in `notes/`).

## Where the code actually is (LOC, Rust / JS+TS, no tests)

| Layer | LOC | Verdict |
|---|---|---|
| `libs/core` (deno_core) + `libs/ops` + `libs/serde_v8` | 64k+11k+3k Rust, 4.8k JS | **Essential** — the engine glue |
| `libs/deno_v8` | 12 | Facade over rusty_v8 150.4 (optional QuickJS backend). Depend on `v8` directly or keep the facade — decide early |
| `ext/webidl`, `ext/web` (+console, url, urlpattern, streams, timers, encoding, Blob/File, MessageChannel, compression, performance) | 20k Rust / 24k JS | **Essential** |
| `ext/fetch`, `ext/websocket`, `ext/net`, `ext/tls`, `ext/http` (`Deno.serve`) | 4.9k+1.4k+7.1k+0.9k+12.2k | **Core** (server + network) |
| `ext/io`, `ext/fs`, `ext/os`, `ext/process`, `ext/signals` | ~13k | **Core** (Deno.* system APIs) |
| `ext/crypto` | 17.6k | **Core** (WebCrypto) |
| `runtime/` (deno_runtime) + `runtime/permissions` | 30k + 13k | **Core** — worker assembly, bootstrap JS, permission system |
| `ext/node` + `node_crypto` + `libs/node_resolver` + `libs/resolver` | 40k Rust + **133k JS** + 12k + 7k + 22k | **Tier 2 (big, optional)** — Node compat |
| `libs/npm*`, `node_shim`, `package_json`, `npmrc` | ~48k | Tier 2 — only if `npm:` / `package.json` needed |
| `cli/` | 176k, of which `tools/` 81k, `lsp/` 40k; **~15–18k needed for `run`** | See below |
| Cloud / niche | see next section | **Cut** |

## What is "cloud" / non-essential, and how hard is it to cut

| Feature | Size | Cut difficulty (measured) |
|---|---|---|
| `ext/kv` (+`denokv_*`), `ext/cron`, `ext/cache` (incl. Deploy "LSC" backend, `DENO_CACHE_LSC_ENDPOINT`), `ext/bundle` | ~6k Rust | **Easy** — done in the spike. Each is a leaf crate with 1–3 hook sites in `runtime/worker.rs`, `web_worker.rs`, `snapshot*.rs`, and entries in `90_deno_ns.js` |
| `ext/webgpu`, `ext/canvas`, `ext/image`, `ext/napi`, `ext/ffi`, `ext/node_sqlite`, `ext/webstorage` | ~30k Rust | **Easy** (done; `localStorage`, GPU, `Deno.dlopen`, N-API lost) |
| `deno desktop` (`runtime/ops/desktop.rs`, `cli/tools/desktop*`, `rt_desktop`) | ~15k | **Easy** (done for the runtime side) |
| Deploy tunnel (`ext/net/tunnel.rs`, `deno_tunnel` QUIC crate, hooks in `net/http/fetch/telemetry`) | small + 39 crates | **Not done.** Hooks are in 5 ext crates; ~1 day |
| Telemetry / OpenTelemetry (`ext/telemetry`) | 4.5k Rust, 138 crates over core | **Not done — the one entangled item.** `ext/http` has ~165 OTel call sites (`lib.rs` 95, `http_next.rs` 38, `service.rs` 26). Not phone-home (exports only to a user-set OTLP endpoint), so it can also simply stay |
| `x-deno-fetch-token` / `CDN-LOOP` headers (`runtime/worker.rs` `request_builder_hook`) | tiny | Deploy plumbing; trivial to drop |
| CLI: `deploy`, `framework`, `publish`, `pack`, `upgrade`, `x`, tunnel login, keyring | ~33k | Delete subcommands |
| CLI: lsp, lint, fmt, doc, test, bench, coverage, bundle, jupyter, repl, pm, installer, compile, task | ~120k+ | Not needed for a runtime; see "tools" below |

Heaviest crates that only the non-`run` CLI tools pull (from `notes/cli-survey.md`): `deno_doc` (255-crate closure), `deno_lint` (206), dprint plugins, `eszip` (210), `deno_tower_lsp` (74), `deno_task_shell` (90), `esbuild_client` (42).

## Spikes (all reproducible; branches in `deno/`, worktrees next to it)

| # | Spike | Result |
|---|---|---|
| S1 | Bare `deno_core` + prebuilt V8 hello world (`spikes/s1-core`) | Builds in 15 s (dev). Needs `features=["v8", ...]` explicitly; the facade errors otherwise |
| S0 | Full `deno_runtime` out-of-tree (`spikes/s0-fullruntime`) | Builds in 45 s dev. **Copy `Cargo.lock` from the monorepo**: it contains `hipstr 0.6.0`, which is *yanked* on crates.io and cannot be re-resolved |
| S2 | Prune cloud/exotic exts from `runtime` (branch `min-runtime`, +1 / −3696 lines) | Compiles; boots; Web+Deno.* smoke test OK. Needed edits: `Cargo.toml`, `lib.rs`, ext lists in 4 files, ~330 lines of JS in `90_deno_ns.js`, `98_global_scope_{shared,window,worker}.js`, and the `deps = [...]` list in `shared.rs` |
| S3 | Prune `deno_node`, `deno_node_crypto`, resolver generics (branch `min-runtime-nonode`, +55 / −1204) | Compiles; passes smoke + extra tests (serve+WebSocket, spawn, HMAC key `structuredClone`, timers). Workers work. See "Node compat" below |
| S4 | Run-only CLI `demin` (`spikes-nv/s3-demin`, ~230 lines) | TS/TSX/JSX via `deno_ast` (swc), http(s)/data/file imports with on-disk cache, import maps, JSON imports, TS Web Workers. No npm/jsr/lockfile. Permission flags are minimal: `-A` and `--allow-{read,write,net,env,run,sys,ffi,import}[=list]` (no `--deny-*`, no prompts); enforcement is the stock `deno_permissions` crate, verified with `notes/perm.ts` |
| S5 | V8 snapshot (`spikes/s4-snapshot`, copy of `cli/snapshot`) | Works unchanged on the pruned runtime, 2.9 MB, ~8 s dev build. Without it startup is 10× slower. Only change: relax the hard-coded `EXPECTED_CONSUMED` assert list |
| S6 | rusty_v8 **152.2.0** instead of 150.4 (branches `v8-bump`, `nonode-v8`) | `deno_core` needs only: wrap 25 `Global::open` calls in `unsafe` (API became `unsafe`; I wrapped mechanically, **not audited**) and delete the removed V8 flag `--no-validate-asm` (so asm.js validation behaviour changes). The full-feature runtime *also* needs fixes in `ext/node/ops/vm.rs` (`MicrotaskQueueHandle::into_raw` gone, 4 closure signature mismatches) — the no-node variant avoids that |

## Findings worth knowing

1. **Node compat is no longer optional in practice in Deno 2.9.** Global `setTimeout/setInterval/clearTimeout/setImmediate`, `process` and `Buffer` are lazily loaded from `ext:deno_node` polyfills. Removing `deno_node` needed rewiring the timer globals to `ext:deno_web/02_timers.js` (works; ids become numbers instead of `Timeout` objects). This is the one place where a "web-only" runtime diverges in behaviour from stock Deno. `ext/crypto` also depended on a symbol defined in `ext/node` (`internals.kKeyObject`; 1-line shim).
2. **Node compat is by far the largest chunk** (~173k Rust+JS LOC in `ext/node`, ~215k with resolvers) and the one that ties you to the Node release treadmill. Removing it also removes the entire V8-API breakage seen in S6 (vm.rs). Keeping it is a product decision, see tiers.
3. **The engine is not the burden; the JS bootstrap wiring is.** Every extension is referenced from ~6 places (Rust ext lists ×4, `shared.rs` deps, JS globals/ns). The snapshot-order comments ("keep in sync with ...") are real: there are 4 parallel ext lists.
4. **`cli/` is mostly tools.** `run` needs ~15–18k of 176k lines. Almost all hard logic (config, workspaces, import maps, npm, lockfile, HTTP cache, emit) already lives in published `libs/*` crates (`deno_resolver`, `deno_config`, `deno_npm`, `deno_lockfile`, `deno_cache_dir`, ...). `cli/lib` (`deno_lib`) is the right base; `cli/rt` (denort) is **not** — it only loads from an embedded VFS. `CliFactory` is a 1640-line DI container whose real job is wiring those `libs/*` factories; a trimmed CLI can use the factories directly (~1–1.5k LOC). Details: `notes/cli-survey.md`.
5. **Non-monorepo Deno crates to adopt** (all on crates.io, all essential): `deno_ast` (swc wrapper, 24 swc crates — will need tracking of swc churn), `deno_graph`, `import_map`, plus small foundation crates (`deno_media_type`, `deno_semver`, `deno_path_util`, `deno_error`, `deno_unsync`, `deno_terminal`). In-repo crates are `=`-pinned against each other, so don't mix a fork with published siblings: **fork the whole monorepo and vendor**.
6. **Build is not painful**: prebuilt V8 is downloaded by rusty_v8 (no gn/ninja); pruned runtime + CLI release build ≈ 1 min on 20 cores (thin LTO). No system packages were needed. The repo pins Rust 1.95; builds fine on 1.99.
7. **rusty_v8 on crates.io is the lever the user identified**: `deno_v8` is just a facade with `v8 = 150.4.0` (QuickJS backend feature exists too). Moving to 152.x is a 30-line change for `deno_core`. If you track rusty_v8 yourself you only own `libs/core` (64k) + `ops`/`serde_v8` as the binding layer — still ~80k LOC, but that is the part that is not Deploy-specific and is tracked by V8 API changes.

## Proposed essential subset

**Tier 0 – engine (must keep):** `libs/{core,ops,serde_v8}`, `deno_v8` or direct `v8`, `deno_unsync`, `deno_error`, snapshot builder.

**Tier 1 – "the runtime" (what `demin` + `nonode-v8` proves):**
- Web platform: `webidl`, `web` (URL, URLPattern, console, streams, Blob/File, events, timers, encoding, MessageChannel/structuredClone, compression, performance, BroadcastChannel in-memory), `fetch`, `websocket`, `crypto`
- `Deno.*`: `io`, `fs`, `os`, `process`, `signals`, `net`+`tls`, `http` (`Deno.serve`), permissions (`runtime/permissions`), Web Workers
- Loader/emit: `deno_ast` (TS/JSX strip-types, no type-check), module loader for file/http(s)/data/JSON/wasm, import maps, cache dir
- Entry point: `run`, `eval`/stdin, `serve` (267 lines), `--inspect` (self-contained, 1.2k + 0.4k)

**Tier 2 – opt-in features, add back only if your projects need them (each is independently removable):**
`npm:`/`package.json`/`node_modules` resolution (`libs/{npm,npm_cache,npm_installer,resolver,node_resolver}` ~48k, all published) + `ext/node` (Node compat, 215k) • `jsr:` imports (JSR keeps running) • lockfile (`deno_lockfile`, 4k) • V8 code cache (300 LOC) • OpenTelemetry • `localStorage`/webstorage • `--watch`/HMR • `Deno.dlopen`/FFI + N-API • WebGPU/canvas/image.

**Cut:** KV, cron, Cache API, bundle, tunnel/deploy/sandbox, desktop, publish/pack, upgrade, framework detect, lsp, lint/fmt/doc/test/bench/coverage/jupyter/repl/pm/installer/compile/task, tsc type-check (use external `tsc`/`tsgo`).

## Risks / unknowns

- **Verification gap**: need to run Deno's WPT and `tests/unit`/`tests/specs` against the pruned build (they are driven by the `deno test` CLI, which isn't in the subset — either keep `deno test`, or run the specs with the stock `deno` binary as the harness). This is the main remaining work item to turn the spike into a product.
- **Security maintenance**: a forked runtime owns security fixes for V8 bumps, `hyper`, `rustls`, `swc`, WebCrypto. Pruning reduces the surface (584 → 508 crates for the runtime when Node compat goes; 854 → 544 for the whole `demin` binary vs stock `deno`, though `demin` also lacks npm/jsr/lockfile/permission flags that a real CLI would add back).
- **Permissions**: enforcement is intact (`runtime/permissions`, checked inside the ops) and works in the pruned build. `demin` has a ~20-line flag parser for `-A`/`--allow-*`; still missing are `--deny-*`/`--ignore-*`, prompts, and `--allow-import` enforcement for module loading, which lives in the CLI's module loader, not the runtime (`demin`'s loader does not check it). `libs/cli_parser` is too heavy to reuse (683-crate closure). The experimental **permission broker** (`DENO_PERMISSION_BROKER_PATH`, JSON-lines over a Unix socket, 267 lines in `runtime/permissions/{broker,ipc_pipe}.rs`) is also runtime-side and kept; only its 3-line activation lives in `cli/lib.rs`. Verified in `demin` against a throwaway Python broker (broker decisions override flags). `DENO_AUDIT_PERMISSIONS` (JSONL audit log) is similarly activated from `cli/lib.rs`.
- **6th-party drift**: `deno_ast`/swc and `deno_graph` are outside the monorepo. If you want `npm:`/`jsr:`, expect to track `deno_graph` too.
- The V8 152 port: unsafe wraps are mechanical and unaudited; `--no-validate-asm` removal changes asm.js handling.
- Numbers use my build profile, not Deno's `opt-level = z`.

## Suggested path if you want to continue

1. Fork the monorepo; start from branch `nonode-v8` (rusty_v8 152, no cloud, no node). Add `demin` as a real `cli` crate (or trim `cli/` using the "keep" list in `notes/cli-survey.md`).
2. Make the 4 ext lists single-sourced (deletes the "keep in sync" burden), drop `EXPECTED_CONSUMED`, and decide telemetry/tunnel (≈2 days).
3. Run WPT + `tests/specs` with stock Deno as the driver; triage.
4. Decide Node compat: if your projects need `node:`/`npm:`, re-enable `ext/node` on top of the same trimmed runtime (it is the largest recurring cost) — the `min-runtime` branch is exactly "everything except cloud/exotic, node kept".
5. Audit the `Global::open` unsafe wraps against rusty_v8 152 docs.

## Layout of this workspace

```
REPORT.md                 this file
notes/                    cli-survey.md (CLI-side deep dive), no-node-spike.md, smoke-test scripts (surface.js, nonode-extra.js, ts/)
deno/                     clone, branches: min-runtime (cloud+exotic pruned, node kept), min-runtime-nonode, nonode-v8 (final), v8-bump
deno-full, deno-nonode, deno-v8bump, deno-nonode-v8   git worktrees of those branches
spikes/ spikes-full/ spikes-nonode/ spikes-v8/ spikes-nv/   throw-away Cargo workspaces (harnesses s0..s4); spikes-nv has the final `demin`
```
Repro of the final binary: `cd spikes-nv && cargo build --release -p s3-demin && cd ../notes/ts && ../../spikes-nv/target/release/demin run --import-map=im.json main.ts` (needs network for the `deno.land/std` import).
