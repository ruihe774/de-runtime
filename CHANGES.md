# Changes

Release notes of De-runtime. Each release has a `## <version>` section, which the
`release` job of the [CI workflow](.github/workflows/CI.yml) publishes as the notes of the GitHub release for tag
`v<version>`. Newest first.

## 2.9.8+post.1 - 2026-11-29

First release: the core of Deno 2.9.8 (`Deno.version.deno`) as a standalone runtime.

### Included

- `de-runtime run` and `de-runtime eval [-p]`, with the Web APIs, the `Deno.*` API (file system, I/O, OS,
  signals, TCP/TLS, `Deno.Command`, `Deno.serve`, `Deno.test`) and the permission system
  (`-A`, `--allow-*`, `--deny-*`, `--no-prompt`).
- Modules: `file:`, `http(s):` and `data:` specifiers; TS, TSX and JSX (types are stripped, not checked);
  JSON and Wasm modules; import maps (`--import-map`). Remote modules are cached in `$DE_RUNTIME_DIR`, else
  `$XDG_CACHE_HOME/de-runtime`, else `~/.cache/de-runtime`.
- `--cert` / `DENO_CERT`, `--location`, `--seed`, `--v8-flags`, and `--coverage[=<dir>]` / `DENO_COVERAGE_DIR`
  (V8 coverage of user scripts).
- `--inspect`, `--inspect-brk` and `--inspect-wait` over the Chrome DevTools Protocol, Web Workers included
  (no SIGUSR1 activation).
- Permission prompts when stdin and stderr are terminals; otherwise a missing permission is denied.
  `--allow-import` is enforced for remote imports.
- A V8 startup snapshot for fast startup.
- Release binaries for Linux x86_64 and aarch64 (glibc 2.31 or newer) and Windows x86_64, with `SHA256SUMS`.

### Not included

- Every other subcommand: no lsp, lint, fmt, test runner, bundler, REPL, type checker, `upgrade`.
- Cloud features (KV, cron, Cache API, Deploy tunnel), telemetry (`Deno.telemetry`; OpenTelemetry is an inert
  stub), Web Storage, WebGPU, canvas, FFI and N-API, CPU profiling (`--cpu-prof`).
- Node compatibility (`node:*`, `npm:`, `process`, `Buffer`), `jsr:` imports, lockfiles, `deno.json` and
  `package.json`.
- The `--unstable-*` flags of removed features and `--allow-ffi` / `--deny-ffi` are rejected with an error
  instead of being ignored.
- `sanitizeOps`, `sanitizeResources` and `sanitizeExit` of `Deno.test` are accepted but not enforced.
- No macOS binaries.
