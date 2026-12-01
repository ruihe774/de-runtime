# Changes

Release notes of De-runtime. Each release has a `## <version>` section, which the
`release` job of the [CI workflow](.github/workflows/CI.yml) publishes as the notes of the GitHub release for tag
`v<version>`. Newest first.

## 2.9.8+post.2 - 2026-11-30

WebCrypto now runs entirely on AWS-LC. `ext/crypto` and every other first-party crate no longer depend on a
RustCrypto implementation crate: `aws-lc-rs` (with `aws-lc-sys` for the cases its safe API cannot express) is
the only crypto implementation in the tree. TLS and QUIC are unchanged. The migration is recorded in
[docs/go-aws-lc.md](docs/go-aws-lc.md).

To make the port tractable, WebCrypto is reduced to what the WebCrypto spec requires, as evidenced by
non-tentative WPT coverage.

### Breaking changes

- Removed the tentative-only algorithms: ML-KEM-512/768/1024, ML-DSA-44/65/87, SLH-DSA, AES-OCB,
  ChaCha20-Poly1305, SHA3-256/384/512, cSHAKE128/256, KMAC128/256, TurboSHAKE128/256, KT128/256
  (`KangarooTwelve`), Argon2i/d/id and X448. These names now throw `NotSupportedError`;
  `crypto.subtle.supports()` reflects the surviving registry.
- Removed the methods that existed only for those algorithms: `SubtleCrypto.getPublicKey()`,
  `encapsulateKey()`, `encapsulateBits()`, `decapsulateKey()` and `decapsulateBits()`.

### Fixed

- AES-GCM decrypts tags shorter than 128 bits (32–128 bits are supported) and uses IVs other than 12 bytes.
  `crypto.subtle.supports()` agrees with encrypt/decrypt.
- ECDSA supports any curve/hash pairing (P-256/384/521 with SHA-1/256/384/512), not just each curve's natural
  digest.
- AES-CTR supports counter lengths 1–128 bits. Wrapping through zero stays valid within one counter period;
  input that would exhaust the counter period is rejected instead of reusing keystream.
- AES-KW works with AES-192 key-encryption keys and rejects plaintext shorter than 16 bytes.
- RSA private keys below 2048 bits import and operate; generation accepts any provider-supported modulus
  length that is a multiple of 128 with public exponent 3 or 65537, and rejects sizes AWS-LC would round down.
- EC JWK private import requires `d` to match `x`/`y`, and EC imports reject hybrid SEC1 point encodings.
- RSA and EC PKCS#8 imports accept RFC 5958 v2 envelopes, including attribute-bearing documents, and verify
  that an included public key matches the private key.
- RSA-PSS and RSASSA-PKCS1-v1_5 signing failures report `OperationError` instead of `TypeError`.

### Changed

- Hashing outside WebCrypto (WebTransport certificate fingerprints, module-cache keys and hashes) also uses
  AWS-LC; cache entries written by earlier builds remain valid.
- The RustCrypto `der`, `pkcs1`, `pkcs8` and `spki` crates remain as ASN.1 format helpers only (0.8 line);
  they perform no cryptographic operation.
- Crypto remains statically linked as before, so a crypto CVE fix still requires a new release of the runtime.
- Added macOS build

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
