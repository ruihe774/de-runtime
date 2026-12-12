# Changes

Release notes of De-runtime. Each release has a `## <version>` section, which the
`release` job of the [CI workflow](.github/workflows/CI.yml) publishes as the notes of the GitHub release for tag
`v<version>`. Newest first.

## 2.9.9+post.3 - 2026-12-11

### Changed

- `chrono` (unmaintained, RUSTSEC-2026-0543) is replaced with `jiff`. The `datetime` of a permission broker request keeps
  the `+00:00` offset, but its fraction now has as many digits as needed (up to 9) instead of 3, 6 or 9.
- The WebSocket close paths wait for the close frame (and the idle ping) to be written at most 5 s, the closing-handshake
  timeout, where they waited for the write without a bound. Visible effects when the peer stays connected but does not read:
  the `close` event of a socket that received a close frame, or whose idle timeout fired, is delayed by up to 5 s (the
  write is then aborted); `server.shutdown()` can take up to 5 s longer for such a connection (before, it did not finish);
  the idle ping no longer delays the idle timeout, which now starts waiting for the pong as soon as the ping is queued.
- A rejected close frame no longer leaves a client socket that is still connecting stuck in `CLOSING` when `close()` was
  called before the handshake finished: the socket now reaches `CLOSED` and fires `error` and `close` as it does when the frame
  is written. Failures of the close frame written in reply to the peer's close frame are ignored, as before.
- Dependency version bumps: `borsh` (1.8.1 -> 1.9.0), `combine` (4.6.9 -> 4.6.10), `derive-io` (0.4.1 -> 0.5.0),
  `getrandom` (0.4.3 -> 0.4.4), `hyper` (1.13.0 -> 1.13.1), `memchr` (2.8.3 -> 2.8.4), `r-efi` (6.0.0 -> 7.2.0),
  `schannel` (0.1.30 -> 0.1.31), `serde` (1.0.229 -> 1.0.230), `serde_json` (1.0.154 -> 1.0.157),
  `simd_cesu8` (1.2.0 -> 1.2.1) and `unicode-segmentation` (1.13.3 -> 1.14.0).

### Fixed

- A WebSocket write that the peer never reads (a peer that stays connected but stops reading, so the TCP send buffer is
  full) no longer keeps the connection and the process alive after the socket is closed. Closing the resource now cancels
  pending and queued writes (frames of `send()`, pings, close frames). The closing-handshake timeout, the idle timeout
  and `server.shutdown()` end the connection, and the JS side waits for a close frame at most 5 s (#57).

## 2.9.9+post.2 - 2026-12-08

### Added

- `Deno.x.symbols.ref` and `Deno.x.symbols.unref`: `worker[Deno.x.symbols.unref]()` and `worker[Deno.x.symbols.ref]()` (and
  `{ [Deno.x.symbols.ref]: false }` in the `Worker` options) let the parent exit while the worker runs, and
  `self[Deno.x.symbols.unref]()` in a worker ends the worker once it is idle despite its "message" listener. Unrefing a
  `Worker` also unrefs its control events, so a parent that exits never sees an uncaught error of the worker or messages not
  yet delivered.

### Changed

- The raw HTTP/1.1 server of `Deno.serve` reads at most 64 KiB of a request body ahead of the handler (see Fixed).
  It reads ahead to notice the client going away, which aborts `request.signal` and stops a streamed response. So once
  64 KiB of an unread body is buffered, a disconnect goes unnoticed until the handler reads the body or the response
  body fails to write. A handler that ignores a large request body therefore keeps running, with `request.signal` not
  aborted, until it responds, and a streamed response that rarely writes stops only at its next write after the client
  is gone. Before, the server buffered the whole body in memory to watch for the disconnect.
- Dependency version bumps: `ahash` (0.8.15 -> 0.8.16), `clipboard-win` (5.4.3 -> 5.5.0),
  `fqdn` (0.5.2 -> 0.5.3), `par-core` (2.0.0 -> 2.1.0), `rustc-hash` (2.1.3 -> 2.1.4),
  `signal-hook-registry` (1.4.8 -> 1.4.9), `sync_wrapper` (1.0.2 -> 1.0.3),
  `v8` (158.0.0 -> 158.1.0), and `reqwest` (0.12.28 -> 0.13.5).
- `x509-parser` is replaced with `x509-cert`.

### Fixed

- `WebSocket.close()` no longer waits without bound for the peer's close frame: after 5 s the socket is `CLOSED` and
  `close` fires once with code 1006 and `wasClean` false, in the client and the server role (port of upstream #37089,
  denoland/deno#27924). The timer is unrefed, so it never delays exit.
- The idle timer of a server WebSocket (`idleTimeout` of `Deno.upgradeWebSocket`) is cancelled on every path that
  closes the socket: the closing handshake timeout, a protocol error, a failed close and a peer that ends the connection
  without a close frame. Before, only a close frame cancelled it (the `close` listeners meant for it called
  `clearTimeout`, which does not know system timers, and are removed), and the timer delayed exit by up to half of
  `idleTimeout` (15 s by default).
- When the idle timeout closes a server WebSocket while the peer's close frame arrives, `close` fires once. It fired a
  second time, with code 1001 and after an `error` event, once the idle close frame was written. The idle close now also
  reports the closed socket to the inspector's `Network` domain, like the other close paths.
- A default reader of a stream backed by a resource (files, `fetch` and `Deno.serve` bodies, TCP connections, child
  process output) gets a chunk of the exact size after a short read, instead of a view that kept the whole 64 KiB
  buffer alive (port of upstream #37092, denoland/deno#37063). A short read is copied; BYOB readers keep their buffer.
- The raw HTTP/1.1 server no longer reads a request body ahead of a slow handler without bound (port of upstream
  #37222, denoland/deno#37210): while the reader has buffered bytes left, the server does not read more to check for a
  closed connection, the read-ahead stops at 64 KiB (see Changed), and the read size limit of the body counts the decoded
  payload, not the chunked framing.

## 2.9.9+post.1 - 2026-12-07

Rebased on Deno 2.9.9. This release follows upstream's version bump (`Deno.version.deno` is 2.9.9 and the in-tree crates
carry upstream's 2.9.9 versions), tightens the WebSocket protocol handling, and removes more code that only the dropped
Node compatibility used.

### Upstream 2.9.9

Deno 2.9.9 ([release notes](https://github.com/denoland/deno/releases/tag/v2.9.9)) is mostly the type checker, install,
npm and Node compatibility, which this runtime does not have. Most fixes that apply to the runtime came in with the
upstream merges of the earlier 2.9.8 post releases. Each upstream change that concerns the runtime, and where it is:

- V8 15.8 (#37269), the read permission to resolve source maps from disk (#37274) and the stream resource sink addressed
  by resource id (#37272): 2.9.8+post.7, +post.6 and +post.5.
- Write permission re-checked in fd-based `fchmod`/`fchown` (#37271), path permissions re-checked in fd-based
  `fstat`/`futimes` (#37243) and stripped internal ops no longer re-exposed by the fast-op upgrade (#37270, where the
  fork removed the upgrade instead): 2.9.8+post.4.
- `V8Slice` uses the byte length of the backing store (#37306): new in this release (cherry-picked).
- The inspection of an uninitialized `AbortSignal`, `AbortController`, `Blob` or `File` prototype no longer throws
  (#37101), `AbortSignal.any()` validates its input (#36293), the default parameters of `Deno.*`, `WebSocket`,
  `EventSource` and stream APIs no longer allocate a null-prototype object (#36940), and the `errno` lookup of the
  TTY code builds on Android (#36890): already in the tree from the upstream merges.
- Dependencies: `rustls` 0.23.48 (#37059, #37278), `quinn-proto` 0.11.19 (#37060), `url` 2.5.9 (#37250) and `flate2`
  1.1.11 (#37253) are locked here.
- Not applicable, because the part is not in the fork: the native `tsc` type check and its reverts, `sync-types` and
  `--unstable-tsgo` (#35868, #35938, #36102, #36104, #35642, #35894, #35937, #35966, #36171, #36178, #36697, #36883,
  #35641, #35871, #37057, #37088, #37241); `deno install` and npm (#36907, #36909, #37102); `deno upgrade`
  (#37051); `deno coverage` (#37128); sloppy imports (#36221); the `deno.json` schema (#36938); N-API (#36895,
  #36991); `node:*` (#37084, #37273, #37277, #37296); the test harness (#36177).

### Differences from upstream 2.9.9

A summary; every API difference is in [docs/deno-x.md](docs/deno-x.md), every release in this file.

- **Commands.** `de-runtime run`, `eval` and `test` only; no lsp, lint, fmt, bundler, REPL, type checker or
  `upgrade`. Types are stripped, not checked (`--no-check` is accepted).
- **Not included.** Node compatibility (`node:*`, `npm:`, `process`, `Buffer`), `jsr:`, lockfiles and
  `deno.json`/`package.json`, KV, cron, the Cache API, the Deploy tunnel, `Deno.telemetry` (an inert stub),
  Web Storage, WebGPU, canvas, FFI and N-API, `--cpu-prof`, `Deno.lint` and `Deno.jupyter`.
  The `--unstable-*` and permission flags of removed features are rejected.
- **Crypto.** AWS-LC is the only implementation, for WebCrypto, hashing and TLS. WebCrypto is reduced to what the spec
  requires (the tentative algorithms and `SubtleCrypto` methods are gone).
- **Additions.** `Deno.x` (`serialize`/`deserialize`, `crypto.CryptoHasher`, `crypto.timingSafeEqual`, `hash.crc32`
  and `adler32`, `symbols`), `Deno.version.deRuntime`, fd-based chmod/chown on `Deno.FsFile`, `BufferSource` reads,
  the permission broker (`DENO_PERMISSION_BROKER_PATH`, with the `kill` and `spawn` objects of its `run` requests),
  `de-runtime test`, and CDP `Network` profiling in the inspector.
- **Behaviour.** `navigator.language` follows V8's locale; there is no SIGUSR1 inspector activation; a missing
  permission is denied unless stdin and stderr are terminals; `--allow-import` is enforced by the CLI.
- **Internals.** The runtime's own JS is type-checked TypeScript evaluated as native ES modules in the startup snapshot
  (with fast-call ops in it), V8 coverage can include it (`--features no-snapshot`), the registry crates developed in Deno
  repositories are vendored, `fastwebsockets` is in the tree, and the crate names and layout still match upstream.
  The tests are upstream's unit tests, a slice of its specs and the WPT suite, plus the smoke and PTY tests.

### Added

- `Deno.version.deRuntime`: the de-runtime release (`2.9.9+post.1`); `Deno.version.deno` stays the upstream version.
- Smoke tests for the WebSocket protocol (`websocket_protocol`): masking, fragmentation, control frame size and
  `Sec-WebSocket-Accept` validation, driven with raw sockets against both the server and the client.
- `tools/unused_ops.js`, which lists the ops that nothing uses, and `docs/old-deps-allowed.txt`, the allowlist of the CI
  step that reports old dependencies.

### Changed

- `fastwebsockets` moved from `vendor/` to `libs/fastwebsockets` and follows RFC 6455 more closely. The server rejects
  unmasked client frames and the client rejects masked server frames, a server never masks, every control frame is
  limited to 125 bytes, data messages may not interleave, and a fragmented message is capped in size (a
  `MessageTooLarge` error). The client handshake verifies `Sec-WebSocket-Accept` and matches `Connection`/`Upgrade` as
  token lists; the server validates the method, HTTP version, `Connection`, `Upgrade` and key, and ignores whitespace around
  `Sec-WebSocket-Version`. A text message that ends inside a character is rejected instead of truncated. It computes
  `Sec-WebSocket-Accept` with aws-lc and validates UTF-8 with `simdutf8`; its features, axum support, benches and examples
  are gone, and the workspace license is `MIT AND Apache-2.0`. It sends no Close frame on a protocol error (documented).
- `atob` and `btoa` use V8's `Uint8Array` base64 methods (`setFromBase64`, `toBase64`) with a shared scratch buffer, and
  `FileReader.readAsDataURL`, the WebSocket URL credentials and the inspector network events encode with
  `toBase64`. Results, errors and the WPT base64 tests are unchanged; short inputs are about 2-3x slower
  (0.05-0.07 us to 0.18 us).
- Dependencies: `rand` 0.10, `hickory` 0.26, `approx` 0.7, `fast-socks5` 1.0,
  `x509-parser` 0.18, `cssparser` 0.38, `web-transport-proto` 0.7, `rustyline` 19 and `nix` 0.31.4, all inherited
  from `[workspace.dependencies]` with no `=` pins; the resolver is version 3. `Deno.resolveDns` with explicit name
  servers keeps EDNS opt-in (hickory 0.26 enables it by default).
- The network interface enumeration (`Deno.networkInterfaces()`) is in-tree (`ext/os/net_interfaces.rs`: `getifaddrs` on
  unix, `GetAdaptersAddresses` on Windows) instead of the `netif` crate, with its caveats documented; `cooked-waker`
  and `async-stream` are dropped.
- `tools/old-deps.py` classifies each old package as workspace, vendor or transitive, follows the build edges below the
  workspace members, and the CI step compares crate names against the allowlist. The CI graph is reordered, lint runs on
  all OSes (the full matrix only in a full build) and the CI is refactored.
- `tools/check_primordials.js` uses TypeScript 7.1's `async` and `ast` APIs.
- `docs/permission-broker.md` says that requests carry no Web Worker identity, so a worker's `permissions` option is
  ignored; use a separate process for isolation.

### Fixed

- `V8Slice` reads the byte length of the backing store (upstream #37306).
- The `https_client_auth` test server survives a failed handshake, and the fetch tests use the `fast_socks5` server
  API of 1.0.

### Removed

- Unused ops and the code only they used: `op_import_sync`, `op_import_sync_with_source`,
  `op_get_non_index_property_names`, `op_get_constructor_name`, `op_get_env_no_permission_check`,
  `op_http_new_response_native_static`, `op_net_validate_multicast`, `op_net_get_ips_from_perm_token` (and
  `NetPermToken`), `op_net_get_system_dns_servers`, `op_node_unstable_net_listen_udp`, `op_bootstrap_color_depth`,
  `op_bootstrap_unstable_args` (and `BootstrapOptions::color_level`), the base64 ops (`op_base64_atob`,
  `op_base64_btoa`, `op_base64_encode_from_buffer`, `op_base64_decode`, `op_base64_decode_into`, the three
  `op_base64url_*`) and the simdutf FFI of `ext/web`, and the core test ops `op_add_async`, `op_error_async`,
  `op_error_async_deferred` and `op_panic` (the other test ops are compiled under `cfg(test)`, and
  `libs/core/ops.d.ts` no longer declares them).

## 2.9.8+post.8 - 2026-12-06

### Added

- `Deno.x.serialize(value)` (returns a `Uint8Array`) and `Deno.x.deserialize(buffer)`: V8's structured serialization
  (`core.serialize`/`core.deserialize`). `deserialize` accepts an `ArrayBuffer`, `SharedArrayBuffer`, typed array or
  `DataView` and throws a `TypeError` for anything else.
- `Deno.x.crypto.CryptoHasher`: a streaming hash and HMAC (`update`, `copy`, `digest`, `digest(hashInto)`, `static hash`) over
  aws-lc: md5, sha1, sha224/256/384/512, sha512-256, sha3-*, ripemd160, blake2b256, shake128/256. A plain hasher resets on
  `digest()`; an HMAC hasher is consumed (its context is zeroed and freed at once). Every input and `hashInto` is a `BufferSource` (`ArrayBuffer`, `SharedArrayBuffer`, any view), turned into a
  `Uint8Array` by the JS class so that the native `update` is a V8 fast call. See
  [docs/deno-x.md](docs/deno-x.md#denoxcryptocryptohasher).
- `Deno.x.crypto.timingSafeEqual(a, b)`: constant-time comparison of two `BufferSource`s (aws-lc `CRYPTO_memcmp`, a V8 fast
  call); a `RangeError` when the lengths differ (as in Node and Bun).
- `Deno.x.hash.crc32(data, seed?)` and `Deno.x.hash.adler32(data, seed?)`: CRC-32 (`crc32fast`) and Adler-32 (`simd-adler32`) of a
  `BufferSource` as a `number`, V8 fast calls; `seed` is the checksum of the preceding data. See [docs/deno-x.md](docs/deno-x.md#denoxhash).
- `Deno.x.symbols.v8BreakIterator`: `Intl[Deno.x.symbols.v8BreakIterator]` is the non-standard `Intl.v8BreakIterator`, which is
  otherwise removed.
- `de-runtime test [OPTIONS] <FILE|DIR>...`: runs the `Deno.test` cases of each file in a fresh worker, with one report and
  one summary for all of them. Directories are searched for test modules. It supports `ignore`, `only`, `each` (`Deno.test.each`,
  `.only.each`, `.ignore.each`), steps, the module hooks (`beforeAll`, `afterAll`, `beforeEach`, `afterEach`), `sanitizeExit`,
  the per-test `permissions` option and `--filter=<TEXT|/REGEX/>`. It never prompts for permissions, and a `Deno.exit()` ends
  only the file that called it (a failure). `sanitizeOps` and `sanitizeResources` are accepted but not enforced. Globs,
  `--parallel`, `--fail-fast`, `--inspect*` and `Deno.bench` are not supported. See the `test` rows of the README.
- Docs: [docs/deno-x.md](docs/deno-x.md) (the fork's `Deno.x` APIs and every other difference from upstream's API) and
  [docs/permission-broker.md](docs/permission-broker.md) (the permission broker protocol, including the `kill` and `spawn` objects below).
- Smoke tests: `crypto_hasher`, `v8_serialize`, `v8_break_iterator`, `perm_broker`, `perm_broker_spawn` and the `test` cases.

### Changed

- The permission broker is told what a signal targets: the `run` request of `Deno.kill()` (and `Deno.Process.kill()`) to a pid
  other than the runtime's own carries a `kill` object (`targetPid`, canonical `signal` name, and `child`, whether the target
  is a live child of the requesting worker). Brokers written for upstream ignore it. A signal to the runtime's own pid and
  `ChildProcess.kill()` are not sent.
- The permission broker is told what a spawn runs: the `run` request that names the program (the one after the broker denied
  the allow-all question) carries a `spawn` object (`args`, the resolved `env` the child will get, and the absolute
  `cwd`). It applies to `Deno.Command`, `outputSync()` and `Deno.run()`. Brokers written for upstream ignore it, and the
  allow-all question stays bare. Non-UTF-8 text in the environment is converted lossily (see the docs). Nothing changes
  without a broker.
- `docs/old-deps.py` and `docs/check_extensions.py` moved to `tools/old-deps.py` and `tools/check-extensions.py`, and the
  records of past reviews and migrations to `docs/records/`.

### Removed

- The autobahn WebSocket fuzzing files in `ext/websocket/autobahn/`, which nothing used any more, and the empty
  `runtime/permissions/README.md`.

## 2.9.8+post.7 - 2026-12-05

V8 15.8, JS coverage of the runtime's own modules, `BufferSource` arguments for the read APIs, and a faster-to-build
optimized profile.

### Added

- `--coverage` can report the runtime's own JS/TS: build with `--features no-snapshot` and the `ext:` modules are evaluated
  when each runtime (main and Web Workers) is created, after the collector attached. `tools/js_coverage_report.js` maps the
  V8 coverage back to the `.ts` sources as lcov (lines follow the c8 rule), and the `js-coverage` CI job uploads it to
  Codecov with the `js` flag.
- A `release-lite` build profile (thin LTO, 256 codegen units) for local builds that need an optimized binary.
- A type-aware `prefer-primordials` lint pass (TypeScript 7 API), run by `tools/lint.js` and in CI; the findings in the tree
  now use primordials.

### Changed

- Upgraded V8 to 15.8 (upstream #37269). `--inspector-live-edit` is removed, as V8 removed it.
- `Conn.read`, `Stdin.read`, `FsFile.read` and `FsFile.readSync` accept any `BufferSource` (typed array, `DataView` or
  `ArrayBuffer`) instead of a `Uint8Array` only, so part of a buffer can be filled without a copy. The `Reader` and
  `ReaderSync` interfaces still take `Uint8Array`.
- The runtime reserves no embedder data slots beyond the module map (upstream's two for `node:vm` are gone).
- The dev scripts in `tools/` run with Bun, and CI no longer installs Deno. `bun lint` is disabled until Bun 1.4.6.
- All remaining dependencies are inherited from `[workspace.dependencies]`. The cached V8 invalidation in CI handles cargo's
  new build-dir layout.

### Fixed

- The WebTransport `datagrams.writable` follows the WebTransport algorithm: a chunk that is not a `BufferSource` rejects with
  a `TypeError`, the size limit is compared to the byte length, and the represented bytes are copied. `ArrayBuffer` and
  `DataView` chunks used to send an empty datagram or throw, and a `Uint16Array` was truncated element by element.
- `TextDecoder` streaming skips an empty `DataView` or `ArrayBuffer` chunk like an empty typed array.
- Tests: the two `ctrl_c` signal tests no longer race on the process-wide SIGINT, and the WPT
  `timer-nesting-not-inherited-in-microtask` test is marked flaky.

## 2.9.8+post.6 - 2026-12-04

Fast-call paths for ops in the snapshot and for accessors, more built-ins that no longer depend on patchable globals, a source
map permission fix from upstream, strict type checking, and dependency upgrades.

### Added

- Smoke tests: `primordials_patched` and `primordial_tamper`; and the `source_map_cross_scheme` spec.

### Fixed

- Resolving a source map from disk requires read permission (upstream #37274).
- `URLSearchParams#toString` (the `url.search` update and `Request`/`Response` bodies), the multipart serialization of
  `FormData` and the `ReadableStream` methods used by `EventSource` no longer look up user-patchable methods at call time, so
  a subclass or patched prototype cannot change their output.
- WebTransport (`Promise.withResolvers`), the client `WebSocket` (the `%TypedArray%.prototype.buffer` getter) and the WebIDL
  sequence converter (the iterator's `next`, read once as GetIteratorDirect does) use primordials.
- A getter and a setter of one property shared the op context of the setter, so with op metrics enabled the getter was
  dispatched to the setter.
- The `deno_core` snapshot tests segfaulted in about half of the parallel runs; each runs alone in a child process
  (`isolated_snapshot_test!()`). The runtime is not affected.

### Changed

- Ops baked into the startup snapshot keep their fast-call path (the fast overload is a fifth external reference per op).
  `performance.now()` 52.8 -> 24.9 ns, `TextEncoder.encodeInto` 51.8 -> 15.3 ns per call (release build).
- `#[fast]` getters and setters get a fast-call path, which covers the 68 getters of the geometry classes and `ImageData`
  (`DOMPoint.x` 11.4 -> 6.0 ns, `ImageData.width` 11.8 -> 6.6 ns per read). Constructors stay slow.
- The runtime TypeScript is checked under `strict` and the related options (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noUnusedLocals`, ...); the type checker, the JS formatter (`bun fmt`) and the CI job names
  moved accordingly, and the whole tree was reformatted.
- Upgraded dependencies, among them `http` 1.6.0, `sys_traits` 0.1.30 and `junction` 2.1.0.

## 2.9.8+post.5 - 2026-12-03

The runtime's own JavaScript becomes type-checked TypeScript evaluated as native ES modules in the snapshot, plus
fixes cherry-picked from upstream and found while typing the code.

### Added

- `de_transpile` (`libs/transpile`), an oxc-based TypeScript/JSX transpiler that the runtime build uses to strip the types of
  `ext:` sources. TC39 decorators are rejected with an error until oxc lowers them.
- Type checking of the runtime TypeScript with TypeScript 7 (`tsconfig.json`, `tools/typecheck.js`, generated
  `libs/core/ops.d.ts` from `tools/gen_ops_dts.js`, shared typings in `libs/core/core.d.ts` and `ext/globals.d.ts`), a CI step.
  The `@ts-nocheck` line is gone from all runtime files.
- `tools/check_import_cycles.js`, a CI step that keeps the imports between the runtime modules acyclic (with a selftest).
- A `flaky` category in the unit harness expectations for tests that depend on a measurement near a threshold
  (`readableStreamEmittingManyChunks` is listed).
- Smoke tests: `global_properties`, `runtime_modules`, `constructor_requires_new`, `unsupported_transport`,
  `webtransport_streams`, `webtransport_datagram_options`, `webtransport_varint`; and the upstream `stream_body_sink_lifetime` spec.

### Fixed

- WebTransport streams are finished and released: `close()` now finishes the QUIC send stream so the peer reads EOF, `abort()`
  sends `RESET_STREAM` (a `WebTransportError` `streamErrorCode` is mapped to the HTTP/3 error code space, new
  `op_quic_send_stream_reset`), and resources are no longer left to garbage collection (upstream #36827).
  Resource-backed streams are released through one ownership-aware helper in the collect, serve, HTTP response and wasm
  streaming fast paths.
- The write side of a stream resource is its own resource addressed by resource id instead of a raw pointer, so a closed or
  bogus sink id is a no-op rather than a use after free (upstream #37272).
- Calling a cppgc class constructor without `new` (`DOMPoint()`, `DOMPoint.call(proxy)`) throws a `TypeError` instead of
  wrapping the global object or crashing (upstream #33664).
- `Deno.listen`, `Deno.listenDatagram` and `Deno.connect` threw a `ReferenceError` instead of "Unsupported transport"
  (upstream #37279); WebTransport used the unimported `NumberIsNaN` and `TypedArrayPrototypeGetLength` (upstream #37280).
- WebTransport `decodeVarint` used wrong masks for 14/30/62-bit values, and `readVarint` built its buffer view with a
  misplaced parenthesis.
- `globalThis.fetch.length` is 1 again (the forwarding wrapper made it 0).
- The harness looked up test names with `in`, so a failing test named `constructor` or `toString` was taken for a listed one.
- Extension sources were never type-stripped because the media type came from the `ext:...js` specifier; they are now parsed
  as TypeScript and emitted as ASCII.

### Changed

- The runtime's own JavaScript (`ext/`, `runtime/js/`) is written as TypeScript ES modules and the startup snapshot evaluates
  them as native ES modules (`ext:core/mod.js` and `ext:core/ops` are real modules, `de_transpile` only strips the types of
  each file). The imports between them form a DAG, checked in CI by `tools/check_import_cycles.js`; the cycles in `ext/web` are
  broken with two leaf modules (`00_inspect_proxy`, `00_not_serializable`) and a registration hook
  (`setMessagePortPrototype`).
- All extension scripts are evaluated in the snapshot instead of on first use: the globals and `Deno.*` APIs that were lazy
  accessors (`Response`, `Headers`, `ReadableStream`, `WebSocket`, `TextEncoder`, `fetch`, `Deno.serve`, ...) are plain
  data properties. Programs that use none of them pay about 0.5-1 ms and 1 MB more at startup; programs that use fetch, streams
  or `Deno.serve` start about 3-4 ms faster. The WPT expectations drop the idlharness failures this fixed.
- CI clippy also lints test targets (`--all-targets`).

### Removed

- From the `deno_core` fork: `lazy_loaded_js`, `lazy_loaded_esm`, `synthetic_esm` and the plain-script `js` list in
  `extension!` (with `Extension::js_files`, `ExtensionSourceType`, `LoadedSources::js`), `core.loadExtScript` (and
  `op_load_ext_script`, `op_set_captured_bootstrap`), `propWritableLazyLoaded`/`propNonEnumerableLazyLoaded`, the residual
  lazy sources of the snapshot build and `RuntimeOptions::residual_lazy_*_sources`, and the orphaned
  `execute_script_with_cache`/`CreateCodeCacheError`. Nothing used them once all scripts were eager.
- The inert telemetry JS (`ext:deno_telemetry/*`) and the span code of `fetch` and `Deno.serve` that only ran when tracing was
  enabled (never); `op_fetch_promise_is_settled`; the unused `TlsConn` peer-certificate hook (its op was removed together with
  `node:` compat).
- The unused dynamic-import scan of `de_transpile`.

## 2.9.8+post.4 - 2026-12-02

Security fixes cherry-picked from upstream, CDP Network profiling for the inspector, and cleanups.

### Added

- CDP `Network` domain support for the CLI inspector (`--inspect*`): fetch and WebSocket traffic is reported
  to the debugger, with request lifecycles, empty chunks and cancellation handled, fetch backpressure preserved
  and WebSocket frames encoded as inspector frames (#8).
- `Deno.FsFile` exposes fd-based chmod/chown through `Deno.x.symbols`.

### Fixed

- fd-based `chmod`/`chown` re-check write permission, and fd-based `stat`/`utime` re-check path
  permissions (upstream #37271, #37243). Smoke tests cover the re-checks and the deny-read case.
- Internal ops that are stripped from the runtime are no longer re-exposed by the post-snapshot fast-op upgrade
  (upstream #37270); the upgrade and the fast-call op rebinding are removed, and a smoke test asserts the
  internal ops stay hidden.

### Changed

- Dependency updates from upstream: `url` 2.5.9, `flate2` 1.1.11, `notify` 8.2.2.
- The permission specs that depended on `node:` are ported to smoke tests using Deno APIs.
- The upstream JS/TS format and lint pipeline is restored, and the tree is formatted and lint-clean.

### Removed

- The unused `deno_native_certs` and `rustls-pemfile` dependencies.

## 2.9.8+post.3 - 2026-12-01

Maintenance release from a review of the fork's own code, recorded in
[docs/records/smell-review.md](docs/records/smell-review.md). Removed code that only served deleted features, fixed the
worker configuration gaps the review found, and vendored the registry crates developed in Deno repositories.

### Fixed

- `navigator.language`/`navigator.languages` follow V8's locale (the OS/environment locale) in the main worker
  and Web Workers instead of always being `en`, and `-L/--log-level` now reaches the bootstrap JS debug logger,
  not just the Rust `log` crate. Both are wired through `WorkerConfig` for every worker.
- ECDSA signing failures report `OperationError` (`SigningError`) like the RSA paths instead of `TypeError`;
  WebCrypto requires `OperationError` there.
- Static-import resolution errors for Wasm modules no longer carry a synthetic source position derived from the
  generated JS wrapper (a newline-free Wasm module importing a missing bare specifier used to be reported at
  `2:35`).
- `ArenaSharedAtomic` releases its raw mutex on the failure paths of `allocate_if_space` and `reserve_space`
  instead of deadlocking the next caller (upstream issue #37244); both failure paths have capacity-one
  regression tests.
- `Deno.listenTls` with a certificate resolver no longer stalls the client when the connection is accepted
  before its ClientHello arrives. Tokio 1.54 starts accepted sockets out as readable, exposing an unhandled
  `WouldBlock` in the TLS acceptor, which failed the server handshake while leaving the socket open; the
  vendored `rustls-tokio-stream` now retries acceptor reads and alert writes, so late and fragmented
  ClientHellos complete and resolver failures reach the client (upstream issue #51).

### Removed

- Dead Node-compat surfaces left after `deno_node`: the `nodeSpawnChild`/`nodeSpawnSyncChild` entry points,
  `op_node_spawn_child` and its Node-only fields/symbols in `ext/process`; the `node:http` WebSocket upgrade
  branch and `op_http_ws_create_from_stream_resource` in `ext/http`; and the now-unused npm process-state
  tempfile/provider, which also drops the `deno_fs` and `tempfile` dependencies from `ext/process`.
- `Deno.lint` and `Deno.jupyter`, which could only throw "only available in" a subcommand this runtime does not
  have. The `Deno.test`/`Deno.bench` compatibility no-ops stay. The smoke suite asserts the absence.
- The unreachable `deno serve` execution surface (mode, serve options/branches, `executionModes`,
  `--serve-port`-style plumbing), the dead `disable_offscreen_canvas` switch, `origin_storage_dir`, and the
  orphaned `hmr` Cargo feature.
- The empty `unstableIds.webgpu` registration left after WebGPU was dropped.
- Snapshot source minification: `DENO_SNAPSHOT_MINIFY_SOURCES` used to spawn an external `deno` process running
  rolldown via npm. Snapshot and residual sources now always go through the normal transpile path.
- Ten unused dependency entries: `filetime`, `log` (ext/net), `rustls-webpki` (ext/fetch), `rustls-pki-types`
  (ext/tls), `sys_traits` (runtime), `deno_ast` and `unicycle` (libs/core dev), `deno_web`/`deno_webidl`
  (ext/fetch dev) and `deno_webidl` (ext/web dev), plus the now-unused `num-traits`, `rustls-pki-types` and
  `tempfile` workspace entries. Six dead crypto error variants and vestigial post-RustCrypto parameters went
  with them.
- The four-crate `v8` Cargo feature that selected the only remaining engine backend: `rusty_v8` is now a
  non-optional dependency of `deno_v8`, and the feature, its `compile_error!` and the passthrough features are
  gone.

### Changed

- The registry crates developed in Deno repositories are vendored under `vendor/` and applied through
  `[patch.crates-io]`: the `deno_*` crates (`deno_ast`, `deno_error`, `deno_error_macro`, `deno_media_type`,
  `deno_native_certs`, `deno_path_util`, `deno_terminal`, `deno_unsync`) plus `boxed_error`, `fastwebsockets`,
  `import_map`, `rustls-tokio-stream`, `urlpattern` and `wasm_dep_analyzer`. `v8` (rusty_v8) is the only such
  crate still resolved from crates.io. Local edits are warning fixes in `deno_terminal` (a `[lints.rust]`
  block) and `deno_unsync` (an explicit lifetime), the acceptor fix in `rustls-tokio-stream` described above,
  removal of `fastwebsockets`' ignored non-root profile tables, and `import_map`'s MIT `LICENSE`, which its
  published package omitted; `deno_ast/LICENSE` differs only by line endings.
- Rust toolchain is 1.100.1 (rustfmt and clippy only). CI lints the whole workspace
  (`cargo clippy --workspace -D warnings`), and a non-blocking `docs/old-deps.py` step reports direct
  dependencies whose locked version is over a year old. New dependency versions must be at least 3 days old
  (`global-min-publish-age`).
- Release builds use `opt-level = 2` (was size-optimized `opt-level = 'z'`, a negligible size difference here);
  the unused `release-lite`/`release-with-debug` profiles and per-crate profile overrides are gone.
- `tests/harness/expectations/unit.json` skips the ML-DSA-only test file as one `files` entry instead of 38
  per-test expected failures; the `inspector_ws_events` spec's skip reason now correctly names the missing
  `--watch` flag. The async-stub rebuild test is `#[ignore]`d because it needs the `deno` CLI.
- The AES-GCM IV/tag-length policy and the import-time hash-name validation are documented at their validation
  sites; both were already the behavior of the AWS-LC port.

## 2.9.8+post.2 - 2026-11-30

WebCrypto now runs entirely on AWS-LC. `ext/crypto` and every other first-party crate no longer depend on a
RustCrypto implementation crate: `aws-lc-rs` (with `aws-lc-sys` for the cases its safe API cannot express) is
the only crypto implementation in the tree. TLS and QUIC are unchanged. The migration is recorded in
[docs/records/go-aws-lc.md](docs/records/go-aws-lc.md).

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
