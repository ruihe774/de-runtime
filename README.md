<p align="center"><img src="docs/logo.svg" alt="De-runtime logo" width="120"></p>

# De-runtime

[![CI](https://github.com/ruihe774/de-runtime/actions/workflows/CI.yml/badge.svg)](https://github.com/ruihe774/de-runtime/actions/workflows/CI.yml)
[![Codecov](https://codecov.io/github/ruihe774/de-runtime/graph/badge.svg)](https://codecov.io/github/ruihe774/de-runtime)

A small, fast JavaScript/TypeScript runtime: the core of [Deno](https://github.com/denoland/deno)
(the `Deno.*` API, Web APIs and the permission system) without the cloud and tooling parts.

Commands:
```
de-runtime run [OPTIONS] <FILE|URL|-> [ARGS...]
de-runtime eval [-p] [OPTIONS] <CODE> [ARGS...]
de-runtime test [OPTIONS] <FILE|DIR>...
```

Your code:
```ts
// hello.ts
const res = await fetch("https://example.com");
console.log(res.status, (await res.text()).length);
```

Run!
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

**Intended:** for whom wants a secure and auditable JS/TS code sandbox.
Exposure surfaces are smaller with unwanted features stripped.
Security fixes are focused and continued, and [permission broker](docs/permission-broker.md)
is improved.

**Not intended:** frontend development and backend development in Node's ecosystem.
No Node compatibility is provided, and most npm packages simply cannot work.
Please migrate to Node or Bun.

## Features

- **Engine:** `deno_core` on V8 ([rusty_v8](https://github.com/denoland/rusty_v8)), with a startup snapshot.
- **Web APIs:** URL, URLPattern, streams, fetch, WebSocket, Web Workers, WebCrypto, Blob/File,
  timers, EventTarget, MessageChannel, compression, BroadcastChannel, console, and more.
- **`Deno.*`:** file system, I/O, OS, subprocesses (`Deno.Command`), signals, TCP/TLS, `Deno.serve`, plus the fork's own
  `Deno.x`; every difference from upstream's API is listed in [docs/deno-x.md](docs/deno-x.md).
- **Permissions:** secure by default, with `-A` and `--allow-*[=list]` flags. An external permission broker can decide every
  check instead: see [docs/permission-broker.md](docs/permission-broker.md).
- **TLS:** the Mozilla root certificates plus the CA files of `--cert` (or `DENO_CERT`).
  `de-runtime --help` lists every flag and environment variable.
- **Modules:** `file:`, `http(s):` and `data:` specifiers; TS, TSX and JSX (types are stripped, not
  checked); JSON and Wasm modules; import maps via `--import-map=FILE`. Remote modules are cached in
  `$DE_RUNTIME_DIR`, else `$XDG_CACHE_HOME/de-runtime`, else `~/.cache/de-runtime`; without any of
  them (no home directory either) the runtime refuses to start.
- **Debugging:** `--inspect`, `--inspect-brk` and `--inspect-wait` serve the Chrome DevTools Protocol
  (Chrome's `chrome://inspect`, VS Code), Web Workers included. A debugger can send `Network.enable`
  on a target to record `fetch()` and WebSocket activity, including headers and captured bodies.
  Request bodies are captured for `fetch()` only when static (not streamed), and remote module downloads are not recorded. There is no SIGUSR1 activation.

## Deliberately not included

- Cloud and Deploy features: KV, cron, Cache API, the Deploy tunnel.
- Telemetry: OpenTelemetry is an inert stub (`ext/telemetry` keeps the crate and extension names so
  `ext/http` and `ext/fetch` stay mergeable with upstream), and the `Deno.telemetry` API is gone.
- Web Storage: `localStorage`, `sessionStorage` and `Storage` are not included.
- Node compatibility: `node:*`, `npm:`, `process`, `Buffer`.
- WebGPU, canvas, FFI and N-API.
- CPU profiling: `--cpu-prof` and the runtime's built-in profiler.
- Everything but `run`, `eval` and `test`: no lsp, lint, fmt, bundler, REPL, type checker or `upgrade`.
- CommonJS: every module is an ES module, `.cjs` and `.cts` included. TypeScript's `export =` and
  `import x = require()` are rejected, and `require`, `module` and `exports` are not defined.
- `jsr:` imports, lockfiles and `deno.json` / `package.json` configuration.
- Test sanitizers: `sanitizeOps` / `sanitizeResources` are accepted by `test` and by the unit-test harness but not
  enforced (`sanitizeExit` is).

The `--unstable-*` flags of the features above (`--unstable-kv`, `--unstable-cron`, `--unstable-webgpu`,
`--unstable-detect-cjs`, ...) and the permission flags of a removed capability (`--allow-ffi`,
`--deny-ffi`) are rejected with an error rather than silently ignored.

## Support at a glance

CLI features:

| Feature | Supported |
| --- | :---: |
| `run`, `eval` | ✅ |
| Permission flags (`-A`, `--allow-*`, `--deny-*`) | ✅ |
| `--cert` / `DENO_CERT` | ✅ |
| `--import-map`, `--location`, `--seed`, `--v8-flags`, `--coverage` | ✅ |
| `--no-prompt`, `--ignore-read`/`--ignore-env`, `--unsafely-ignore-certificate-errors`, `-q`/`-L` | ✅ |
| `--unstable-*` flags of included features (`net`, `worker-options`, `vsock`, `raw-imports`, ...) | ✅ |
| `--no-lock`, `--no-config`, `--no-check` (accepted, no effect) | ✅ |
| `--inspect`, `--inspect-brk`, `--inspect-wait` | ✅ |
| `file:`, `http(s):`, `data:` imports; TS/TSX/JSX, JSON, Wasm | ✅ |
| `test` (files and directories, serial; `--filter`) | ✅ (no globs, no `--parallel`, `--fail-fast`, `--inspect*` or `Deno.bench`) |
| `--cpu-prof` | ❌ Use `--inspect` and CDP profiling instead. |
| `jsr:`, `npm:`, `node:` imports | ❌ Use import maps or https://esm.sh/ instead. |
| `--lock`, `--config`, `--node-modules-dir`; lockfiles and `deno.json` / `package.json` | ❌ Use whatever package manager you prefer instead (`npm`, `pnpm`, `yarn`, `bun`) and configure an import map. |
| lsp, lint, fmt, test runner, bundler, REPL, type checker, `upgrade` | ❌ Use whatever dev tools you prefer instead (`tsc`, `eslint`, `oxlint`, `esbuild`, `swc`, `bun`). |

APIs:

| API | Supported |
| --- | :---: |
| Web APIs (URL, URLPattern, streams, fetch, WebSocket, Web Workers, WebCrypto, Blob/File, timers, EventTarget, MessageChannel, compression, BroadcastChannel, console) | ✅ |
| `Deno.*` file system, I/O, OS, signals, TCP/TLS | ✅ |
| `Deno.Command`, `Deno.serve`, `Deno.test` | ✅ |
| `alert`, `confirm`, `prompt` | ✅ |
| `Deno.x`: extensions not in Deno: `serialize`/`deserialize` (V8 structured serialization) and `Deno.x.symbols` (`chmod`, `chmodSync`, `chown`, `chownSync` methods of `Deno.FsFile`, e.g. `await file[Deno.x.symbols.chmod](0o600)`; `Intl.v8BreakIterator`), see [docs/deno-x.md](docs/deno-x.md) | ✅ |
| Permission broker (`DENO_PERMISSION_BROKER_PATH`), see [docs/permission-broker.md](docs/permission-broker.md) | ✅ |
| Web Storage (`localStorage`, `sessionStorage`, `Storage`) | ❌ Just write to a file instead. |
| Node APIs (`process`, `Buffer`) | ❌ Use Deno or Web APIs instead. |
| KV, cron, Cache API, Deploy tunnel | ❌ No vendor lock-in. |
| OpenTelemetry, `Deno.telemetry` | ❌ No telemetry. |
| WebGPU (`navigator.gpu`), canvas | ❌ Probably too heavy for a JS runtime. |
| FFI, N-API | ❌ They undermine the permission model. |

## Installing

Download the archive for your platform from the
[latest release](https://github.com/ruihe774/de-runtime/releases/latest) (see [CHANGES.md](CHANGES.md)):

| Platform | Archive |
| --- | --- |
| Linux x86_64 (glibc 2.31+) | `de-runtime-x86_64-unknown-linux-gnu.tar.gz` |
| Linux aarch64 (glibc 2.31+) | `de-runtime-aarch64-unknown-linux-gnu.tar.gz` |
| Windows x86_64 | `de-runtime-x86_64-pc-windows-msvc.zip` |

Linux:
```bash
target=x86_64-unknown-linux-gnu   # or aarch64-unknown-linux-gnu
base=https://github.com/ruihe774/de-runtime/releases/latest/download
curl -fsSLO "$base/de-runtime-$target.tar.gz"
curl -fsSL "$base/SHA256SUMS" | grep "de-runtime-$target.tar.gz" | sha256sum -c -
tar -xzf "de-runtime-$target.tar.gz"
install -m 755 "de-runtime-$target/de-runtime" ~/.local/bin/   # any directory on your PATH
de-runtime --version
```

Windows (PowerShell): extract the zip, e.g. `Expand-Archive de-runtime-x86_64-pc-windows-msvc.zip .`,
and put the folder with `de-runtime.exe` on your `PATH`. `SHA256SUMS` in the release lists the checksums.

## Building

You need Rust (`rustup` installs the toolchain pinned in `rust-toolchain.toml`), `git`, and a
C toolchain (`gcc`/`clang` and `make` on Linux, the Visual Studio C++ build tools on Windows).
The build downloads a prebuilt V8 archive (about 200 MB), so it needs network access the first time.

```bash
git clone https://github.com/ruihe774/de-runtime && cd de-runtime
cargo build --release -p de-runtime
./target/release/de-runtime run -A script.ts
```

The binary is `target/release/de-runtime` (`de-runtime.exe` on Windows); copy it anywhere, or run
`cargo install --path cli --locked`. The V8 startup snapshot is generated during the build on the
build machine, so build on the architecture you run on. Release binaries are built with
`cargo zigbuild` against glibc 2.31 (see the `build-release` job in `.github/workflows/CI.yml`).

## Releasing

Add a `## <version>` section to [CHANGES.md](CHANGES.md), merge it to `main`, and push the tag:
`git tag v<version> && git push origin v<version>`. The tag runs the whole [CI workflow](.github/workflows/CI.yml)
(WPT included); its `release` job then packages the binaries built by that run and creates the GitHub release with
the section as its notes.

## Testing

```bash
tests/smoke/run.sh target/release/de-runtime   # end-to-end smoke tests
cargo build -p test_server && tests/harness/run.sh   # Deno's upstream unit tests
tests/wpt/run.sh setup && tests/wpt/run.sh run --all # web-platform-tests (needs uv, see tests/wpt/README.md)
```

This is an early fork. Behaviour is verified by `tests/smoke` and by the restored upstream unit tests
(`tests/harness/run.sh`, checked against `tests/harness/expectations/unit.json`: skipped files for removed features,
and the few known failures, each with a reason), and by about 4,900 web-platform-test files
(`tests/wpt/run.sh`, checked against `tests/wpt/runner/expectations/`). A slice of Deno's `tests/specs` is run by `tests/specs_runner/run.sh`.

## Repository layout

```
cli/        the `de-runtime` binary: argument parsing, module loader, workers
snapshot/   build script that creates the embedded V8 startup snapshot
runtime/    worker assembly, bootstrap JS, permissions
ext/        extensions: web, fetch, net, http, fs, io, os, process, crypto, ...
libs/       deno_core, deno_ops, serde_v8, ...
tests/      smoke tests, upstream unit tests, harness and test utilities
docs/       design docs (permission-broker.md, deno-x.md); docs/records/ holds records of past reviews and migrations
```

## License

MIT, see [LICENSE.md](LICENSE.md). Based on code copyright the Deno authors.
