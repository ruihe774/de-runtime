<p align="center"><img src="docs/logo.svg" alt="De-runtime logo" width="120"></p>

# De-runtime

A small, fast JavaScript/TypeScript runtime: the core of [Deno](https://github.com/denoland/deno)
(the `Deno.*` API, Web APIs and the permission system) without the cloud and tooling parts.

```
de-runtime run [OPTIONS] <FILE|URL> [ARGS...]
```

```ts
// hello.ts
const res = await fetch("https://example.com");
console.log(res.status, (await res.text()).length);
```

```bash
de-runtime run --allow-net=example.com hello.ts
```

## Why

Deno's team has announced that the runtime will wind down after a period of maintenance fixes.
De-runtime keeps the part that is most useful to keep alive: the runtime itself. The monorepo is
layered well enough to cut by deleting leaf crates, so what remains is much smaller than Deno while
still starting in about 10 ms thanks to a V8 startup snapshot.

It is a fork, not a rewrite. Crate names (`deno_core`, `deno_runtime`, `deno_*`) and the directory
layout match upstream so fixes can still be merged from `denoland/deno`.

## Features

- **Engine:** `deno_core` on V8 ([rusty_v8](https://github.com/denoland/rusty_v8)), with a startup snapshot.
- **Web APIs:** URL, URLPattern, streams, fetch, WebSocket, Web Workers, WebCrypto, Blob/File,
  timers, EventTarget, MessageChannel, compression, BroadcastChannel, console, and more.
- **`Deno.*`:** file system, I/O, OS, subprocesses (`Deno.Command`), signals, TCP/TLS, `Deno.serve`.
- **Permissions:** secure by default, with `-A` and `--allow-*[=list]` flags.
- **Modules:** `file:`, `http(s):` and `data:` specifiers; TS, TSX and JSX (types are stripped, not
  checked); JSON and Wasm modules; import maps via `--import-map=FILE`. Remote modules are cached in
  `~/.cache/de-runtime` (override with `DE_RUNTIME_DIR`).

## Not included

- Cloud and Deploy features: KV, cron, Cache API, tunnels.
- Node compatibility: `node:*`, `npm:`, `process`, `Buffer`.
- WebGPU, canvas, FFI and N-API.
- Everything but `run`: no lsp, lint, fmt, test runner, bundler, REPL, type checker or `upgrade`.
- `jsr:` imports, lockfiles and `deno.json` / `package.json` configuration.

## Building

You need a recent stable Rust toolchain and a C toolchain.

```bash
cargo build --release -p de-runtime
./target/release/de-runtime run -A script.ts
```

## Testing

```bash
tests/smoke/run.sh target/release/de-runtime   # end-to-end smoke tests
cargo build -p test_server && tests/harness/run.sh   # Deno's upstream unit tests
tests/wpt/run.sh setup && tests/wpt/run.sh run --all # web-platform-tests (needs uv, see tests/wpt/README.md)
```

This is an early fork. Behaviour is verified by `tests/smoke` and by the restored upstream unit tests
(`tests/harness/run.sh`, checked against `tests/harness/expectations/unit.json`: skipped files for removed features,
and the few known failures, each with a reason), and by about 4,900 web-platform-test files
(`tests/wpt/run.sh`, checked against `tests/wpt/runner/expectations/`). Deno's `tests/specs` are not ported yet.

- [ ] Conformance tests: `tests/unit` (1913 pass, 10 known failures, 17 files skipped) and WPT (4,884 files,
      974 with expected failures) are green against their expectations; still to do: CI, a slice of
      `tests/specs`, enforcing `sanitizeOps`/`sanitizeResources` (currently stubbed), the `websocketWriteLock`
      race, and `fetch/api/abort/keepalive.html` (aborting a fetch whose `Response` was dropped does not close the
      connection when the GC has run; the abort signal's dependent signal is collected).
- [ ] Remove the inert Deploy tunnel (`ext/net/tunnel.rs`, `deno_tunnel`) and decide on OpenTelemetry (`ext/telemetry`, ~165 call sites in `ext/http`).
- [ ] Single-source the four duplicated extension lists (`runtime/{worker,web_worker,snapshot,snapshot_info}.rs`).
- [ ] Permission prompts and `--allow-import` enforcement in the loader.
- [ ] Audit the `unsafe` wrappers added for rusty_v8 152 (`Global::open`).
- [ ] Optional tiers: `jsr:`/`npm:` resolution, lockfile, `--inspect`, V8 code cache, `--watch`.

## Repository layout

```
cli/        the `de-runtime` binary: argument parsing, module loader, workers
snapshot/   build script that creates the embedded V8 startup snapshot
runtime/    worker assembly, bootstrap JS, permissions
ext/        extensions: web, fetch, net, http, fs, io, os, process, crypto, ...
libs/       deno_core, deno_ops, serde_v8, ...
tests/      smoke tests, upstream unit tests, harness and test utilities
docs/       design notes
```

## License

MIT, see [LICENSE.md](LICENSE.md). Based on code copyright the Deno authors.
