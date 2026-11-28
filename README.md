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

## What is out

| Removed | Notes |
|---|---|
| Cloud / Deploy: KV, cron, Cache API, bundle, tunnel code paths, `deno deploy`, desktop | Deploy tunnel and OpenTelemetry code is still compiled in but inert (see TODO) |
| Node compatibility: `node:*`, `npm:`, `process`, `Buffer`, `setImmediate`, `global` | Timers are the web implementation (numeric ids) |
| Exotic: WebGPU, canvas/ImageBitmap, FFI, N-API, `node:sqlite`, `localStorage` | |
| Tooling: lsp, lint, fmt, doc, test, bench, bundle, compile, publish, upgrade, task, repl, type checker | |
| `jsr:` imports, lockfile, `deno.json` / `package.json` config | Not implemented yet |

See [docs/feasibility-report.md](docs/feasibility-report.md) for the survey this fork is based on,
[docs/cli-survey.md](docs/cli-survey.md) for what a fuller CLI would need, and
[docs/no-node-spike.md](docs/no-node-spike.md) for how Node compat was removed.

## Layout

```
cli/        the `de-runtime` binary: flags.rs, loader.rs (module loader), worker.rs
snapshot/   build script that creates the V8 startup snapshot embedded in the binary
runtime/    deno_runtime: worker assembly, bootstrap JS, permissions (runtime/permissions)
ext/        extensions (web, fetch, net, http, fs, io, os, process, crypto, websocket, tls, ...)
libs/       deno_core, deno_ops, serde_v8, deno_v8 (rusty_v8 facade), ...
tests/smoke end-to-end smoke tests (bash + TS)
```

Crate names and directory layout are kept as in upstream so that fixes can be cherry-picked
(`git remote` `upstream` = `denoland/deno`).

## Build and test

```bash
cargo build --release -p de-runtime     # prebuilt V8 is downloaded by rusty_v8; no extra tools needed
tests/smoke/run.sh target/release/de-runtime
./target/release/de-runtime run -A script.ts
```

Needs a recent stable Rust (`rust-toolchain.toml` says `stable`) and a C toolchain.

## Status and TODO

This is an early fork; behaviour is verified by `tests/smoke` only, not by Deno's WPT / spec suites.

- [ ] Port a subset of Deno's `tests/unit` and WPT runs to the new CLI.
- [ ] Remove the inert Deploy tunnel (`ext/net/tunnel.rs`, `deno_tunnel`) and decide on OpenTelemetry (`ext/telemetry`, ~165 call sites in `ext/http`).
- [ ] Single-source the four duplicated extension lists (`runtime/{worker,web_worker,snapshot,snapshot_info}.rs`).
- [ ] `--deny-*` / `--ignore-*` flags, prompts, `--allow-import` enforcement in the loader.
- [ ] Audit the `unsafe` wrappers added for rusty_v8 152 (`Global::open`).
- [ ] Optional tiers: `jsr:`/`npm:` resolution, lockfile, `--inspect`, V8 code cache, `--watch`.

## License

MIT, see [LICENSE.md](LICENSE.md). Based on code Copyright 2018-2026 the Deno authors.
