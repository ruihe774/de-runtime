# de-runtime

A minimal JavaScript/TypeScript runtime: the **core of [Deno](https://github.com/denoland/deno)**
(Deno API + Web APIs + permissions) **without the cloud features**, with an
in-house `run`-only CLI. It is a fork of `denoland/deno` made after the Deno team
announced that the runtime will be discontinued
([blog post](https://deno.com/blog/cloudflare)); [rusty_v8](https://github.com/denoland/rusty_v8)
continues to be developed upstream, so the V8 binding is not maintained here.

```
de-runtime run [OPTIONS] <FILE|URL> [ARGS...]
```

## Why this fork exists

Deno announced that its team is joining Cloudflare: the runtime gets monthly fixes for one more year,
then development ends (the project stays open source). Deno Deploy shuts down sooner. rusty_v8 keeps
being developed, so the V8 binding is not part of the maintenance burden.

The idea is that an essential subset is cheaper to maintain than all of Deno. Spikes showed that the
monorepo is layered well enough to cut by *deleting* code: the cloud and exotic extensions are leaf
crates, and the CLI is mostly tools (about 15-18k of its 176k lines are needed to run a script). What
remains is `deno_core` + the Web/`Deno.*` extensions + permissions, a small snapshot-based CLI, and about
544 crates instead of 854, with the same ~10 ms startup. The largest single removal is Node compat
(`ext/node` and its resolvers, about 215k lines), which also had to be unwound from the timer globals.

## What is in

- **Engine:** `deno_core` / `deno_ops` / `serde_v8` on rusty_v8 152.x, startup snapshot (~10 ms start).
- **Web APIs:** URL, URLPattern, streams, fetch, WebSocket, Web Workers, WebCrypto, Blob/File,
  timers, EventTarget, MessageChannel, compression, BroadcastChannel (in-memory), console, ...
- **`Deno.*`:** fs, io, os, process (`Deno.Command`), signals, net/tls, `Deno.serve`, permissions.
- **Permissions:** the stock `deno_permissions` enforcement, `-A` / `--allow-*[=list]` flags, and
  the experimental permission broker (`DENO_PERMISSION_BROKER_PATH`).
- **Modules:** `file:`, `http(s):` (cached under `~/.cache/de-runtime`, override with
  `DE_RUNTIME_DIR`) and `data:` specifiers, TS/TSX/JSX (type stripping, **no type checking**),
  JSON and Wasm modules, import maps (`--import-map=FILE`).

## What was removed

| Removed | Notes |
|---|---|
| Cloud / Deploy: KV, cron, Cache API, bundle, tunnel code paths, `deno deploy`, desktop | Deploy tunnel and OpenTelemetry code is still compiled in but inert (see TODO) |
| Node compatibility: `node:*`, `npm:`, `process`, `Buffer`, `setImmediate`, `global` | Timers are the web implementation (numeric ids) |
| Exotic: WebGPU, canvas/ImageBitmap, FFI, N-API, `node:sqlite`, `localStorage` | |
| Tooling: lsp, lint, fmt, doc, test, bench, bundle, compile, publish, upgrade, task, repl, type checker | |
| `jsr:` imports, lockfile, `deno.json` / `package.json` config | Not implemented yet |

More detail: [docs/cli-survey.md](docs/cli-survey.md) maps what a fuller CLI (`jsr:`/`npm:`, config,
lockfile) would need and which published `libs/*` crates to reuse;
[docs/no-node-spike.md](docs/no-node-spike.md) records what removing Node compat touched, which is
useful when merging upstream changes. Both were written during the spike phase, so paths and branch
names in them are historical.

## Layout

```
cli/        the `de-runtime` binary: flags.rs, loader.rs (module loader), worker.rs
snapshot/   build script that creates the V8 startup snapshot embedded in the binary
runtime/    deno_runtime: worker assembly, bootstrap JS, permissions (runtime/permissions)
ext/        extensions (web, fetch, net, http, fs, io, os, process, crypto, websocket, tls, ...)
libs/       deno_core, deno_ops, serde_v8, deno_v8 (rusty_v8 facade), ...
tests/smoke end-to-end smoke tests (bash + TS)
tests/unit  upstream's `Deno.test` conformance tests, restored unchanged from `d196f635`
tests/harness  runner for tests/unit (`Deno.test` implementation, orchestrator, `run.sh`)
tests/util  vendored deno_std subset (`vendor_std.py`) and the HTTP/TLS/WebSocket test server
tests/testdata  fixtures used by tests/unit
```

Crate names and directory layout are kept as in upstream so that fixes can be cherry-picked
(`git remote` `upstream` = `denoland/deno`).

## Build and test

```bash
cargo build --release -p de-runtime     # prebuilt V8 is downloaded by rusty_v8; no extra tools needed
tests/smoke/run.sh target/release/de-runtime
cargo build -p test_server && tests/harness/run.sh   # upstream unit tests (see tests/harness)
./target/release/de-runtime run -A script.ts
```

Needs a recent stable Rust (`rust-toolchain.toml` says `stable`) and a C toolchain.

## Status and TODO

This is an early fork. Behaviour is verified by `tests/smoke` and by the restored upstream unit tests
(`tests/harness/run.sh`, checked against `tests/harness/expectations/unit.json`: skipped files for removed features,
and the few known failures, each with a reason).
Deno's WPT and spec suites are not ported yet.

- [ ] Conformance tests: `tests/unit` is green against its expectations (1913 pass, 10 known failures, 17 files
      skipped); still to do: CI, WPT, a slice of `tests/specs`, enforcing `sanitizeOps`/`sanitizeResources`
      (currently stubbed), and the `websocketWriteLock` race.
- [ ] Remove the inert Deploy tunnel (`ext/net/tunnel.rs`, `deno_tunnel`) and decide on OpenTelemetry (`ext/telemetry`, ~165 call sites in `ext/http`).
- [ ] Single-source the four duplicated extension lists (`runtime/{worker,web_worker,snapshot,snapshot_info}.rs`).
- [ ] `--deny-*` / `--ignore-*` flags, prompts, `--allow-import` enforcement in the loader.
- [ ] Audit the `unsafe` wrappers added for rusty_v8 152 (`Global::open`).
- [ ] Optional tiers: `jsr:`/`npm:` resolution, lockfile, `--inspect`, V8 code cache, `--watch`.

## License

MIT, see [LICENSE.md](LICENSE.md). Based on code Copyright 2018-2026 the Deno authors.
