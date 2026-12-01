> Record of the survey that preceded the fork's CLI. It was written against upstream `d196f635`, before `cli/` was replaced by the small `run`/`eval` CLI of this repo; it describes Deno's original `cli/`, not this one. The `libs/*` crate analysis was the basis for what was kept. Nothing here is outstanding: the findings were acted on, or rejected where noted in section 4.

# Deno CLI-side survey: what a `deno run`-only CLI needed

Snapshot: `denoland/deno` @ d196f635 (2026-11-28), `deno` 2.9.8, `deno_core` 0.413.0, `deno_runtime` 0.268.0.
Numbers: LOC = `wc -l` of `*.rs` (tests dirs excluded where noted). Crate counts = unique `name version` pairs from
`cargo tree --locked -e normal,build --prefix none` on the host target (linux-aarch64, so Windows/macOS-only crates are not counted;
dev-deps excluded). Computed on an unmodified upstream checkout with `RUSTUP_TOOLCHAIN=stable`.

## 0. Headline findings

* The CLI crate `cli/` is **176k LOC**, of which `tools/` = 81k, `lsp/` = 40k, `util/` = 9k, `tsc/` = 3k (+ big vendored `.d.ts/.js`).
  The pieces a `run`-only CLI needs are ~**15–18k LOC** (~10%) of `cli/`, plus the already-extracted, already-published libs under `libs/`.
* Almost all "hard" logic (workspace/config/import-map resolution, npm resolution/cache/installer, node resolution, lockfile, HTTP cache,
  CJS/ESM analysis, `ResolverFactory`/`WorkspaceFactory`) has already been moved out of `cli/` into `libs/*`, and **those crates are published on crates.io**
  (deno_resolver 0.91, deno_npm 0.72, deno_config 0.110, deno_lockfile 0.62, deno_cache_dir 0.52, node_resolver 0.98 ... all `2026-10-21`).
  So a run-only CLI can be built **on published crates** and the "maintenance burden" is essentially the thin `cli/` glue.
* `CliFactory` (1640 LOC) is a lazy-DI container of ~25 `Deferred<..>` services. It is moderately entangled but **only 3 hard hooks into non-run tools**
  (`tools::installer::{BinNameResolver, InstallReporter}`, `tools::lint::LintRuleProvider`, `tools::bundle::CliBundleProvider`, `tools::run::hmr`), and the type checker
  (`TypeChecker` is constructed in `ModuleGraphBuilder` / `ModuleLoadPreparer`). Removing these is mostly deletion + `Option`ing.
* `cli/rt` (denort) is **not** a good base for a run-from-source CLI: its loader (`EmbeddedModuleLoader`, rt/run.rs 2363 LOC) reads only from an embedded VFS
  produced by `deno compile`; it has no graph builder, no file fetcher, no transpile pipeline, no lockfile, no flags parser. It is a good reference for
  "minimal worker bootstrap" and shows `deno_lib` + `deno_runtime` is enough to host a worker. But it still has 702 crates (normal) in its tree
  (vs 826 for `deno`), i.e. the **runtime exts dominate the footprint, not the CLI tools**.
* `cli/lib` (`deno_lib`, 4.2k LOC) is the right shared layer: `LibMainWorkerFactory` (worker.rs 1112 LOC), `ModuleLoaderFactory` trait, `LibWorkerFactoryRoots`,
  `UnstableConfig`/`CaData` (args.rs), logger, version, npm permission checker, standalone `virtual_fs`. Build the new CLI as a second consumer of `deno_lib` — same way `cli/` and `cli/rt` are.
* `libs/dcore` (1.1k LOC) is a bare `deno_core`-only binary (no deno_runtime); useful as the smallest possible baseline, but it has no Deno.* APIs, no TS, no resolution.
* Interesting: `libs/deno_v8` (`deno_v8` 0.5.0) is a **facade over rusty_v8 150.4.0** (workspace pins `v8 = { package="deno_v8" }`), with an optional **QuickJS backend** (`v8x` 149.4.0-rc.4, feature `quickjs`).
  Published on crates.io; v8 itself on crates.io is already at 152.2.0 (2026-08-20). A fork should depend on `v8` directly or on the facade — decide deliberately.

## 1. Subsystems for `deno run file.{js,ts,tsx}`

Legend: **E** essential, **E\*** essential but can be reduced, **O** optional/cuttable, entanglement with `CliFactory` = how many factory services touch it.

| Subsystem | Where (LOC) | Key crates | Verdict | Entanglement w/ CliFactory / notes |
|---|---|---|---|---|
| Arg parsing | `libs/cli_parser/src` 22.4k (of which tests 11.7k; `defs.rs` 3.5k, `convert.rs` 3.5k, `flags.rs` 1.1k); legacy types `cli/args/flags.rs` 1.2k + `flags_net.rs` 256 | `deno_cli_parser` (dep closure **683** crates!, because it depends on `deno_runtime`, `deno_lib`, `deno_npm_installer`, `deno_bundle_runtime` just for types) | **E\*** | Produces `Flags` (a ~200-field struct). Run needs only: permission flags, `--unstable-*`, `--config/--no-config`, `--import-map`, `--lock/--no-lock`, `--node-modules-dir`, `--cached-only/--no-remote/--no-npm`, `--cert`, `--v8-flags`, `--inspect*`, `--env-file`, `--check`, `--reload`, `--watch`, `--seed`, `--location`, script args. A run-only parser is a few hundred LOC; or reuse `deno_cli_parser` and cut subcommand defs (but the crate's type deps are heavy: flags.rs re-exports bundle/npm_installer types). |
| Config (deno.json/jsonc, package.json, workspaces, import maps, `.npmrc`) | `libs/config` 17.2k, `libs/package_json` 1.5k, `libs/npmrc` 2.1k, `libs/resolver/{workspace,deno_json,import_map}.rs` ~5.9k; `cli/args/mod.rs` (CliOptions) 2.3k | `deno_config` (85 crates), `deno_package_json`, `deno_npmrc`, `import_map` 0.25 (Deno-org, registry), `jsonc-parser` | **E** | `CliOptions` (100 `pub fn`s, 23 files use it) is the god-object wrapping `Flags` + `WorkspaceDirectory`; much is tool-specific (lint/fmt/test/publish config getters). Workspace discovery itself lives in `deno_config`/`deno_resolver::workspace` — reusable as-is. |
| Module graph + loader | `cli/module_loader.rs` 2375, `cli/graph_util.rs` 1394, `cli/graph_container.rs` 172, `libs/resolver/{graph,loader}` ~1.2k+, `cli/resolver.rs` 36 | `deno_graph` 0.111.1 (215-crate closure, `default-features=false`), `deno_resolver`, `deno_ast` | **E** | `CliModuleLoaderFactory` takes 20 ctor args (see factory.rs:1206-1250). `module_loader.rs`/`graph_util.rs` import `type_checker::{TypeChecker,CheckOptions}` and `util::file_watcher` — type-check & watch are **O** and can be `cfg`'d/removed. Also eszip loader (`EszipModuleLoaderProvider`, **O**), HMR hooks (**O**). |
| TS/TSX/JSX transpile | `libs/resolver/emit.rs` 772 (+ `cli/cache/{caches,...}`), `ParsedSourceCache` in resolver factory; `cli/tools/transpile.rs` 565 is a separate subcommand (**O**) | `deno_ast` 0.53.3 `transpiling` (191 crates; **24 swc_* crates**), `deno_media_type` | **E** (swc strip-types; no type-check) | `CliEmitter` = `deno_resolver::emit::Emitter` + cache. Fully reusable via `resolver_factory.emitter()`. Cost is the swc dependency (fixed; in `denort` too). |
| Type checking (`--check`, `deno check`) | `cli/type_checker.rs` 1751, `cli/tsc/` 3246 LOC + vendored `typescript.js` & `.d.ts` snapshots, `cli/cache/check.rs` | embedded tsc via deno_core | **O** | Optional for `run`; drop `--check`. Entangled only via `ModuleLoadPreparer`/`ModuleGraphBuilder` ctor args. Dropping it removes the multi-MB tsc snapshot from build (`cli/build.rs` 594 LOC builds snapshots). Recommend: delegate to external `tsc`/`tsgo` if ever needed. |
| HTTP/JSR/npm resolution + fetch | `cli/file_fetcher.rs` 1235, `cli/http_util.rs` 974, `cli/jsr.rs` 224, `cli/registry.rs` 443, `libs/resolver/file_fetcher.rs` 1092, `libs/cache_dir` 5.3k | `deno_cache_dir` (80), `deno_fetch`/reqwest-like stack via `deno_runtime`, `deno_graph` JSR/npm bits | **E** (remote imports + `jsr:`) | `CliFileFetcher` + `HttpClientProvider` + `GlobalHttpCache` + `ProgressBar`. JSR is "continuing to operate" per the announcement, so `jsr:` is worth keeping. `registry.rs`/`jsr.rs` are mostly `publish`/`add` support (**O** parts). |
| npm resolution/cache/install | `libs/npm` 22.7k, `libs/npm_cache` 3.2k, `libs/npm_installer` 10.1k (incl. lifecycle scripts, local `node_modules` linker, bin links), `cli/npm.rs` 878, `libs/node_resolver` 6.8k, `libs/node_shim` 5.6k, `libs/resolver/npm/*` | `deno_npm` (86), `deno_npm_cache` (135), `deno_npm_installer` (194), `node_resolver` (92) | **E** if `npm:` / `node_modules`/`package.json` support is a goal; else **O** | Single largest *optional-ish* area (~48k LOC in libs, all published). `npm_installer_factory` (factory.rs:663-800) is the entangled bit (`InstallReporter` from `tools::installer`, `PackageCaching`, `maybe_npm_install` in tools/run). Layering within: BYONM (`node_modules` + package.json only, no registry) is a much smaller subset than managed npm. |
| Lockfile | `libs/lockfile` 3.9k, `libs/resolver/lockfile.rs` 838; import-from pnpm/yarn/bun/npm lockfiles ~3.3k in resolver | `deno_lockfile` (57) | **E\*** (integrity of remote deps; `--frozen`) | Importers for yarn/pnpm/bun/npm lockfiles are **O**. Worker writes lockfile at exit (`CliMainWorker`). |
| Cache dirs (`DENO_DIR`) | `cli/cache/*` 2.5k (cache_db 818, module_info 443, incremental 281, code_cache 254, node 209, check 172, fast_check 169, caches 143); `deno_dir` in `libs/cache_dir` | `rusqlite` (via `deno_webstorage`) | **E** (deps/, gen/, npm/, `dep_analysis_cache`, `node_analysis_cache`) | `Caches` (factory.rs:405) opens SQLite DBs; `check.rs`, `fast_check.rs`, `incremental.rs` are **O** (check/publish/fmt). |
| Permission flag handling | flags in `libs/cli_parser`; parsing/descriptors in `runtime/permissions` 13.1k LOC (**deno_permissions**, lives in runtime); `root_permissions_container` factory.rs:1171, `permission_desc_parser` factory.rs:1116; `maybe_setup_permission_broker` lib.rs:821 | `deno_permissions` (74) | **E** | Permission *enforcement* is runtime-side; CLI only builds `PermissionsContainer`. Broker/audit (`DENO_AUDIT_PERMISSIONS`, lib.rs:1095) is **O**. |
| V8 code cache | `cli/cache/code_cache.rs` 254 + `deno_runtime::code_cache`, `deno_lib::worker` hooks | sqlite | **E\*** (startup-speed win; ~300 LOC) | Optional (`cli_options.code_cache_enabled()`); trivially stub-able. |
| Inspector (`--inspect`, `--inspect-brk`) | `libs/inspector_server` 1.2k, `cli/cdp.rs` 410, `factory.maybe_start_inspector_server` factory.rs:1076; `deno_core/inspector.rs` | `deno_inspector_server` (154: hyper+fastwebsockets) | **E\*** — high value for debugging, but self-contained & cheap | Pulls hyper/websocket stack; keep if debug is wanted. |
| Worker bootstrap / run loop | `cli/worker.rs` 824 (`CliMainWorker`, coverage, HMR, lockfile write, `run()`/`run_for_watcher`), `cli/lib/worker.rs` 1112, `cli/tools/run/mod.rs` 512 (+`hmr.rs` 362) | `deno_runtime`, `deno_lib` | **E** | `run_script()` (tools/run/mod.rs:174) is the whole `deno run` path: factory → cli_options → workspace_resolver → node_resolver → resolve main_module → `maybe_npm_install` → `try_run_npm_bin_executable` → worker factory → `worker.run()`. ~10 factory services touched. |
| Entry/boot | `cli/lib.rs` 1538 (dispatch, panic hook, v8 init, logging, otel init, tunnel, permission broker), `cli/main.rs`, `util/{v8,env,fs,text_encoding,progress_bar,retry,draw_thread}.rs` ~9k total | | **E\*** | `lib.rs` dispatch is a 450-line match on `DenoSubcommand`; `run` arm (lib.rs:288-435) also has `deno run` → task-fallback logic (**O**). |
| Task runner | `cli/task_runner.rs` 771, `tools/task.rs` 1678, `tools/task_cache.rs` 565 | `deno_task_shell` 0.33.3 (89) | **O** | `deno run <name>` falls back to tasks (lib.rs:~300-420). Remove for minimal. |
| Watcher / HMR | `util/file_watcher.rs`, `tools/run/hmr.rs` 362, `rt/hmr.rs` 687 | `notify` | **O** | `--watch` nice-to-have. |
| Stdin/eval/repl | `run_from_stdin` (tools/run), `tools/repl` 2.6k | rustyline | `eval`/stdin **E\***, repl **O** | |
| Standalone/compile | `cli/standalone` 2.7k, `tools/compile.rs` 1.6k, `cli/rt` 9.0k, `cli/lib/standalone` 1.8k, `libs/eszip` 5.0k | `libsui`, `eszip` | **O** | Only if you want single-file executables. |

### 1a. CliFactory entanglement (factory.rs, 1640 LOC)

* 25 lazy services (`CliFactoryServices`, factory.rs:302). 40 files reference `CliFactory`, 23 reference `CliOptions`.
* For `run`: needs `cli_options, deno_dir, caches, http_client_provider, file_fetcher, global_http_cache, workspace_factory/resolver_factory (from deno_resolver::factory, 1487 LOC — already extracted), npm_installer_factory, module_graph_builder/creator, main_module_graph_container, module_load_preparer, emitter, code_cache, parsed_source_cache, node_resolver, cjs_tracker, feature_checker, root_permissions_container, permission_desc_parser, root_cert_store_provider, blob_store, fs`.
* Pure dead weight for run: `lint_rule_provider` (:929), `bin_name_resolver` (:441), `type_checker` (:966), `create_compile_binary_writer` (:1151), `install_reporter` (:806), `eszip_module_loader_provider` (:160/:166), `CliBundleProvider` (:1315), `text_only_progress_bar`, `graph_reporter` (publish/info).
* `ResolverFactory`/`WorkspaceFactory`/`NpmInstallerFactory` in `libs/` already carry most of the dependency wiring; `CliFactory` is mostly an adapter layer. A new CLI can use those directly and skip `CliFactory` — expected size of new wiring: **~1–1.5k LOC** (`rt/run.rs` is an existence proof for constructing worker + resolvers w/o CliFactory, though for embedded sources).

### 1b. `cli/rt` and `cli/lib` as bases

| | `cli/lib` (deno_lib) | `cli/rt` (denort) |
|---|---|---|
| Provides | `LibMainWorkerFactory`/`LibMainWorker` (worker create + run + code-cache hooks + coverage/cpu-prof options), `ModuleLoaderFactory` trait, isolate create params (V8 flags, heap), logger, version consts, npm permission checker, `UnstableConfig`, `CaData`, VFS data structures | embedded-VFS module loader (`EmbeddedModuleLoader`), `DenoRtSys` virtual FS (rt/file_system.rs 2141), standalone binary extraction (`libsui`), code cache from embedded data, desktop startup (`rt/desktop.rs` 1658 — **O**), hmr |
| Missing for run-only CLI | arg parsing, config/workspace load, graph building, fetcher, transpile glue, npm install trigger, lockfile, DENO_DIR caches, inspector start | everything above plus network module loading: **it only loads pre-bundled modules** |
| Recommendation | **Use as base** (it's what `cli/` itself uses) | Reference only; don't fork |

## 2. Dependency footprint (unique crates, linux-aarch64, normal+build; normal-only in parens)

| Target | Crates | Notes |
|---|---:|---|
| `deno` (bin) | **854** (826) | |
| `denort` | **734** (702) | 121 fewer than `deno` ⇒ deno−denort = lint/doc/dprint/lsp/zip/rpm/msi/cab/backhand/keyring/crossterm/rustyline/lax-*/pretty_yaml/eszip/esbuild_client/handlebars/comrak/task_shell … |
| `deno_lib` | 708 (682) | thin lib; nearly everything comes via `deno_runtime` |
| `deno_runtime` | **693** (667) | 556 crates over `deno_core` ⇒ runtime exts are 80% of the footprint |
| `deno_core` | **161** (136) | v8 facade + tokio + serde_json + sourcemap + url + wasm_dep_analyzer etc. |

Takeaway: removing every non-run CLI tool only takes `deno` from ~854 ⇒ ~734 crates (`denort`, 14%). Getting meaningfully lower (<300) requires pruning
`deno_runtime` extensions (the other half of the work), not CLI tools.

### 2a. Heaviest crates pulled **only** by non-essential CLI tools (in `deno` but not `denort`; 121 crates)

| Tool / crate | Closure size (crates) | Notes |
|---|---:|---|
| `deno_doc` 0.207.0 | 255 (247 normal) | `deno doc` + docs for publish. Pulls `comrak`, `handlebars`, `pulldown-cmark`… ~24 crates exclusive to it |
| `deno_lint` 0.84.1 | 206 (196) | `deno lint`, also `no_slow_types`; swc-heavy (shared) |
| `dprint-core`/`-plugin-{typescript,markdown,json,jupyter}` | 205/31/24/25 | `deno fmt`; plus `pretty_yaml`, `lax-{css,markup,sql}` |
| `eszip` 0.138.0 (in-repo `libs/eszip`) | 210 | bundles/compile; `rpm`, `msi`, `cab`, `backhand`, `zip`, `plist`, `liblzma` = `deno compile --target …` packaging (rpm 65, backhand 45 crates) |
| `deno_tower_lsp` + `deno-tower-lsp-macros` | 74 | `deno lsp` (40k LOC `cli/lsp`) |
| `deno_task_shell` 0.33.3 | 90 | `deno task` + `deno run <task>` fallback |
| `esbuild_client` 0.7.2 | 42 | `deno bundle` (needs downloaded esbuild binary) |
| `keyring` + `dbus-secret-service` + `libdbus-sys` | 18 | Deploy token store (`tools/deploy.rs`, `ops/deploy.rs`) |
| `rustyline`, `crossterm`, `console_static_text`, `open`, `is-docker`, `is-wsl` | 28/24/13/7 | repl, interactive prompts, browser opener |
| `bsdiff`/`qbsdiff` | 1/21 | `deno upgrade` binary patching |
| `deno_tunnel` (QUIC/quinn) | 80 (39 over core) | **not** CLI-only: statically linked via `ext/net/tunnel.rs` into `deno_runtime` — present even in `denort` |
| `deno_telemetry` + opentelemetry-* | 264 (138 over core) | in `deno_runtime` and `denort`; `cli/lib.rs` init + `tracing-opentelemetry` for `lsp-tracing` |

Dependency of the *essential* tooling for reference (closure sizes, normal): `deno_ast` 191 (swc 24), `deno_graph` 215, `deno_resolver` 153, `deno_npm` 86, `deno_npm_cache` 135,
`deno_npm_installer` 194, `node_resolver` 92, `deno_config` 85, `deno_lockfile` 57, `deno_cache_dir` 80, `import_map` 66, `deno_semver` 75, `deno_package_json` 65. These overlap heavily (all share swc/serde/url/tokio).

### 2b. Deno-org crates outside this repo — source and risk

All 1106 packages in the lock resolve to **crates.io (1025) or in-repo path (81); zero git dependencies**. So a fork can build offline from a vendored `cargo vendor` snapshot.
`cargo metadata` repository fields; "latest" from the crates.io API at survey time.

| Crate (version used) | Repo | Latest on crates.io | Role | Risk / comment |
|---|---|---|---|---|
| `deno_ast` 0.53.3 | denoland/deno_ast | 0.53.3 (2026-07) | swc wrapper: parse/transpile/CJS analysis | **Critical, essential.** Not in monorepo; would be maintained by fork (small wrapper, but tied to swc_* version churn: 24 swc crates) |
| `deno_graph` 0.111.1 | denoland/deno_graph | 0.111.1 (2026-10-20) | module graph, JSR/npm/HTTP specifier graph building, wasm_dep_analyzer | **Critical, essential.** ~215-crate closure; drives `deno_resolver` API |
| `import_map` 0.25.0 | denoland/import_map | 0.25.0 (2026-01) | WICG import maps | Essential; small and stable |
| `deno_media_type` 0.4.0 / `deno_semver` 0.10.1 / `deno_path_util` 0.6.4 / `deno_error` 0.7.1 (0.7.3 avail) / `deno_unsync` 0.4.4 / `deno_terminal` 0.2.3 / `deno_native_certs` / `boxed_error` | denoland/* | current | Small foundation crates (multi-million downloads) | Low risk, rarely change; pin & vendor |
| `deno_task_shell` 0.33.3 | denoland/deno_task_shell | 0.33.3 | `deno task` | Optional |
| `deno_lint` 0.84.1, `deno_doc` 0.207.0 (0.210.0 avail), `dprint-*` (dprint org, **not** Deno), `esbuild_client`, `eszip`(in-repo), `deno_tower_lsp` | | | tools | Optional ⇒ drop |
| `libsui` 0.16.4 | denoland/sui | 0.16.4 | embed data in executables (compile) | Optional |
| `deno_tunnel` 0.8.1 | denoland/deno_tunnel | 0.8.1 (2026-02) | Deploy tunnel (QUIC) | Cloud-only ⇒ drop |
| `urlpattern` 0.4.2 (0.6.0 avail), `rustls-tokio-stream` 0.8.0, `fastwebsockets` 0.10.0/0.8.1, `denokv_{proto,remote,sqlite}` 0.14.0, `wasm_dep_analyzer` 0.4.0, `monch`, `v8_valueserializer`, `deno_whoami`, `file_test_runner` | denoland/* | current | runtime-side support | `urlpattern`, `rustls-tokio-stream`, `fastwebsockets` are needed by runtime exts; `denokv_*` only for `deno_kv` (cloud-flavoured, **O**) |
| `v8` 150.4.0 via `deno_v8` 0.5.0 facade (rusty_v8 now 152.2.0) | denoland/rusty_v8 | 152.2.0 | V8 binding | Continued per announcement ("We will continue supporting rusty_v8") |

**Already-in-repo, but published** (so reusable without the monorepo): `deno_core` 0.413, `deno_ops`, `serde_v8`, `deno_runtime` 0.268, `deno_resolver` 0.91, `deno_config` 0.110, `deno_npm` 0.72, `deno_lockfile` 0.62, `deno_cache_dir` 0.52, `node_resolver` 0.98, `deno_cli_parser` 0.10 (2.5k downloads, brand new), `deno_snapshots` 0.75, `deno_lib` (not published; `deno` 2.9.8 itself is).
Risk: after End-of-development, these keep working on crates.io but won't track new `v8`/swc/Rust releases; a fork must **vendor the workspace and carry the monorepo** (all path crates) — the in-repo lib crates are tightly version-pinned (`=` pins on `deno_ast`, `deno_graph`, `deno_doc`, `deno_lint`, `deno_error`, `deno_path_util`, ...), so mixing a fork with published siblings is brittle.

## 3. Deploy/cloud/Cloudflare-adjacent code in `cli/` (and just below)

| What | Path | LOC | Verdict |
|---|---|---:|---|
| `deno deploy` subcommand (fetches Deploy CLI from JSR, runs it in-process) | `cli/tools/deploy.rs` | 134 | cut |
| Deploy token ops (keyring) | `cli/ops/deploy.rs` (+ `keyring` dep) | 46 | cut |
| Deploy tunnel (`--tunnel`, `DENO_DEPLOY_*`, `tunnel-login`) | `cli/lib.rs` `auth_tunnel`/`initialize_tunnel` (~lines 1318–1420+, gated at :1043), `cli/args` flags, `libs/cli_parser/src/{defs,flags,convert}.rs`, `cli/tools/task.rs`, `cli/util/env.rs` | ~150 in lib.rs | cut |
| Tunnel transport inside runtime | `ext/net/tunnel.rs` + `deno_tunnel` (QUIC/quinn) + hooks in `ext/net/{ops,raw,lib}.rs`, `ext/http/{lib,http_next,request_properties}.rs`, `ext/node/ops/tcp_wrap.rs`, `ext/fetch/proxy.rs`, `ext/telemetry/lib.rs` | 168 + hooks | cut (runtime-side; Deploy-only) |
| Deploy sandbox (`deploy --sandbox`, `DENO_DEPLOY_CLI_SANDBOX`) | `cli/tools/deploy.rs` | (above) | cut |
| `deno serve` | `cli/tools/serve.rs` + `serve` arm lib.rs:436 | 267 | **keep optional**: thin wrapper over `Deno.serve` (ext/http) default-export convention — Workers-like programming model; cheap |
| `deno desktop` (webview/app packaging) | `cli/tools/desktop.rs` 8363, `desktop_devtools.rs` 2441, `cli/rt_desktop` 2624+, `cli/rt/desktop.rs` 1658, `lib.deno.desktop.d.ts` | **~15k** | cut |
| JSR publish / pack | `cli/tools/publish/` 7473, `cli/tools/pack/` 2289 (npm tarball), `cli/registry.rs` 443, `unfurl_utils.rs` 301 | ~10.5k | cut (JSR *consumption* stays in graph/resolver) |
| Framework detection for `compile .` (Next/Astro/Fresh/…) | `cli/tools/framework.rs` | 1852 | cut |
| Telemetry/OTel (`OTEL_DENO`, user-facing OTLP export) + crash/"report_event" | `ext/telemetry` 4.5k (lib.rs 3.4k, grpc/console exporters), `deno_telemetry` init in `cli/lib.rs:1069-1110`, `cli/rt/lib.rs`, `deno_telemetry::report_event` in `tools/run/mod.rs`; `tracing-opentelemetry` for LSP | ~4.5k + 138 crates over core | **cut or feature-gate** (not Deploy-only, but user-visible OTel is a nice-to-have; `report_event` only emits to the *user-configured* OTLP exporter when OTEL_DENO is set — verified in ext/telemetry/lib.rs:1936, no hard-coded Deno endpoint — so it is not phone-home) |
| Upgrade (self-update from dl.deno.land) + background upgrade check | `cli/tools/upgrade.rs` 3559, `#[cfg(feature="upgrade")]` in `tools/run/mod.rs:197`, `lib.rs:495`, `tools/serve.rs:50` | 3.6k | cut (points at Deno-hosted binaries; will go stale) |
| `deno x` (npx-like) | `cli/tools/x.rs` | 998 | optional |
| JSR/`jsr.io`, `deno.land/x` registry completion & LSP registries | `cli/jsr.rs` 224, `cli/lsp/registries.rs` | | JSR stays (infra moving to Cloudflare); `deno.land/x` registry may go stale |
| KV / Cron / Cache (Deploy-flavoured runtime APIs; `denokv_*` crates, `ext/kv` 2.1k, `ext/cron` 1.9k, `ext/cache` 1.7k) | ext/ | ~5.7k | runtime survey (cut; 136/10/39 crates over core) |

Totals to delete from `cli/`: deploy/tunnel/desktop/publish/pack/framework/upgrade/x ≈ **~33k LOC** (+ `tools/` rest: lint 9.3k, test 7.1k, pm 7.0k, bundle 4.9k, installer 4.0k, coverage 3.5k, repl 2.6k, bench 1.4k, jupyter 0.7k, init 0.6k, fmt 3.0k, doc, info, clean, compile 1.6k, lsp 40k).

## 4. Recommended essential subset for the CLI side (`deno run`-only), as of the survey

What was built instead: a new `cli/` of about 3.4k LOC with its own flag parser (no `deno_cli_parser`, `Flags`, `CliOptions` or `CliFactory`), remote-module fetch and cache, and no graph builder, npm, JSR, lockfile, `deno.json` or type checker; `deno_lib` and `cli/rt` were removed. Point 3 below was followed; the npm/JSR/lockfile parts of point 1 were not.

1. **Keep**: `cli/lib` (deno_lib), `deno_runtime`/`deno_core`/`deno_v8` (runtime survey elsewhere), `libs/{resolver,config,package_json,npmrc,lockfile,cache_dir,node_resolver,npm,npm_cache,npm_installer(optionally)}` — published crates.
   From `cli/`: `factory.rs` (trimmed), `module_loader.rs`, `graph_util.rs`, `graph_container.rs`, `file_fetcher.rs`, `http_util.rs`, `npm.rs`, `jsr.rs`(parts), `worker.rs`, `cache/{cache_db,caches,code_cache,module_info,node}.rs`, `args/{flags,mod}.rs` (trimmed), `tools/run/mod.rs`, minimal `lib.rs`, minimal `util/`.  ≈ 15–18k LOC.
2. **Cut first (cheap, big win)**: lsp, desktop, publish/pack, deploy/tunnel, upgrade, compile/standalone/rt, lint/fmt/doc/test/bench/coverage/bundle/jupyter/repl/pm/installer, type_checker+tsc (replace with "no type-check; use external tsc"), task runner.
   Crate count effect on CLI side alone is modest: 854 → ~734 → (no tsc/eszip/…) maybe ~700. The real footprint lever is `deno_runtime` extensions.
3. **Biggest design decision**: replace `Flags`/`CliOptions` (two god-objects, 3.4k LOC + ~22k in cli_parser) with a small `RunFlags`/`RunOptions` type and construct `deno_resolver::factory::{WorkspaceFactory, ResolverFactory}` + `deno_npm_installer::factory::NpmInstallerFactory` directly (these already take their own option structs) — skipping `CliFactory`.
4. Hard-to-avoid third-party maintenance: swc (24 crates), `deno_ast`, `deno_graph`, `import_map` (Deno-org; small but must be taken over), plus tracking `rusty_v8` bumps for the whole `deno_core` stack.
5. Notable: `deno_v8` facade lets `deno_core` be built against rusty_v8 150.x today; v8 is already at 152.x on crates.io — bumping requires touching `libs/deno_v8` and possibly `deno_core` (64k LOC) for API breaks. Lock that surface early.

## 5. Caveats

(Measurement notes from the time of the survey.)

* Dep counts are host-target only and by `name+version`; some crates appear in two versions (e.g. `base64` 0.22/0.23, `fastwebsockets`). "Exclusive" per-direct-dep counts are tiny because everything shares swc/tokio/hyper/serde — closures are the better metric.
* LOC counts are physical lines, include comments/blank, exclude `tests/` dirs; `libs/cli_parser/src/tests*.rs` (11.7k) is included in its 22.4k.
* Numbers come from an unmodified upstream checkout, since `--locked` fails on a tree with edited manifests.
