# `Deno.x` and other API changes from upstream

De-runtime implements the `Deno.*` API of the Deno version in `cli/version.txt` (`Deno.version.deno`). This document lists
where it differs: what it adds (everything in `Deno.x`, plus a protocol extension), what it changes, and what it removes.
[CHANGES.md](../CHANGES.md) has the history; this is the current state.

## `Deno.x`

`Deno.x` is a frozen, null-prototype namespace for the fork's own APIs, so that they can never collide with a name Deno adds
later. It has no unstable flag. Its members:

### `Deno.x.serialize(value)` and `Deno.x.deserialize(buffer)`

```ts
function serialize(value: unknown): Uint8Array<ArrayBuffer>;
function deserialize(buffer: ArrayBufferLike | ArrayBufferView): unknown;
```

V8's structured serialization (the `ValueSerializer` wire format, the one `v8.serialize` of Node uses): the types
`structuredClone` handles, such as `Map`, `Set`, `Date`, `RegExp`, `BigInt`, typed arrays and `Error`, survive a round trip,
as do cycles.

- `serialize` throws `TypeError` for values that cannot be cloned (functions, symbols), like `structuredClone`. The result is
  a `Uint8Array` over a fresh `ArrayBuffer`.
- `deserialize` takes an `ArrayBuffer`, a `SharedArrayBuffer` or any view (typed array or `DataView`, honouring its offset and
  length). Anything else is a `TypeError`; truncated or malformed bytes throw an `Error`. Do not deserialize untrusted bytes
  unless the data format is acceptable to you: the wire format is V8's and may change between V8 versions, so do not persist it
  across runtime upgrades.

### `Deno.x.symbols`

A frozen object of symbols. A symbol names an *operation*, not a class: any class that gains the operation implements the
same symbol, so code can write `obj[Deno.x.symbols.chmod](mode)` without caring about the class.

| symbol                         | implemented by | signature                                                |
| ------------------------------ | -------------- | -------------------------------------------------------- |
| `Deno.x.symbols.chmod`         | `Deno.FsFile`  | `(mode: number) => Promise<void>`                        |
| `Deno.x.symbols.chmodSync`     | `Deno.FsFile`  | `(mode: number) => void`                                 |
| `Deno.x.symbols.chown`         | `Deno.FsFile`  | `(uid: number \| null, gid: number \| null) => Promise<void>` |
| `Deno.x.symbols.chownSync`     | `Deno.FsFile`  | `(uid: number \| null, gid: number \| null) => void`        |
| `Deno.x.symbols.v8BreakIterator` | `Intl` (a property key) | see below                                       |

```ts
using file = await Deno.open("secret.txt", { read: true });
await file[Deno.x.symbols.chmod](0o600);
file[Deno.x.symbols.chownSync](null, 100); // keep the owner, change the group
```

**`FsFile` chmod and chown** are the file-descriptor versions of `Deno.chmod` and `Deno.chown` (`fchmod`/`fchown`), which
Deno only exposes through `node:fs`. They are non-enumerable methods on `Deno.FsFile.prototype`. A `null` `uid` or `gid` leaves
that id unchanged. They need write permission, **checked against the opened file**: the permission system re-resolves the path
of the file descriptor, so opening a file read-only and later calling `chmod` on it is still a `--allow-write` (or
`--deny-write`) question, and the prompt names the call (`Deno.FsFile.prototype[Deno.x.symbols.chmod]()`).

**`Intl[Deno.x.symbols.v8BreakIterator]`** is the non-standard `Intl.v8BreakIterator` (`new Intl[sym](locale, { type })`,
`adoptText`, `next`, ...). Upstream removes `Intl.v8BreakIterator` at startup, and so does de-runtime, but captures the
constructor first and defines it under this symbol key (non-enumerable, writable, configurable) for code that needs it.
Because it is a symbol key, `Object.keys(Intl)` stays empty.

## Other additions

- **Permission broker signals.** The `run` request of `Deno.kill()` carries a `kill` object (`targetPid`, `signal`, `child`)
  that upstream does not send. See [permission-broker.md](permission-broker.md#signals).
- **`BufferSource` reads.** `Conn.read`, `Stdin.read`, `FsFile.read` and `FsFile.readSync` accept any `BufferSource` (typed
  array, `DataView` or `ArrayBuffer`), where upstream takes a `Uint8Array`, so part of a buffer can be filled without a copy.
  The `Reader` and `ReaderSync` interfaces still take `Uint8Array`.
- **`navigator.language` and `navigator.languages`** follow V8's locale (the OS or environment locale), in the main worker and
  in Web Workers, instead of always being `en`.
- **Runtime-level.** A V8 startup snapshot evaluates every extension script, so all globals and `Deno.*` members are plain data
  properties rather than lazy accessors; the runtime's own JavaScript is TypeScript compiled to native ES modules.

## Behavioural fixes from upstream's behaviour

These follow the specs or fix upstream bugs, and are visible to programs:

- WebTransport `datagrams.writable` rejects a chunk that is not a `BufferSource` with `TypeError` and copies the represented
  bytes (`ArrayBuffer` and `DataView` chunks work); stream `close()` sends FIN and `abort()` sends `RESET_STREAM`.
- `TextDecoder` streaming skips an empty `DataView` or `ArrayBuffer` chunk.
- `DOMPoint()`-style cppgc constructors called without `new` throw `TypeError`.
- `Deno.listen`, `listenDatagram` and `connect` throw "Unsupported transport", not `ReferenceError`.
- Resolving a source map from disk requires read permission (upstream #37274).

## Removed or different from upstream

### Not present

| Upstream API | State |
| --- | --- |
| `Deno.openKv`, `Deno.cron`, `caches` (Cache API), the Deploy tunnel | removed |
| `Deno.telemetry`, OpenTelemetry | removed (`ext/telemetry` is an inert stub) |
| `localStorage`, `sessionStorage`, `Storage` | removed |
| `Deno.dlopen`, `Deno.UnsafePointer` and the rest of FFI, N-API | removed; `--allow-ffi`/`--deny-ffi` are errors |
| `Deno.bundle` | removed |
| `Deno.lint`, `Deno.jupyter` | removed |
| `navigator.gpu` (WebGPU), `OffscreenCanvas`, `ImageBitmap` | removed |
| `node:*`, `npm:`, `process`, `Buffer`, `setImmediate` | removed (no Node compatibility) |
| `jsr:` imports, `deno.json`, `package.json`, lockfiles | removed |
| Subcommands other than `run`, `eval` and `test` | removed |
| `--cpu-prof` | removed |

`--unstable-*` flags of removed features are rejected with an error instead of being ignored. `Deno.test` runs under
`de-runtime test` (see [Command line](#command-line)); `Deno.bench` exists but is not run. `sanitizeOps` and `sanitizeResources`
are accepted and not enforced (the unit test harness runs them).

### WebCrypto is reduced to what the spec requires

Crypto runs entirely on AWS-LC. Algorithms that exist only in the WICG "modern algorithms" drafts (tentative in WPT) are
gone and throw `NotSupportedError`, and `crypto.subtle.supports()` reflects that:

- ML-KEM-512/768/1024, ML-DSA-44/65/87, SLH-DSA, AES-OCB, ChaCha20-Poly1305
- SHA3-256/384/512, cSHAKE128/256, KMAC128/256, TurboSHAKE128/256, KT128/256 (`KangarooTwelve`)
- Argon2i/d/id, X448

The methods that served them are removed: `SubtleCrypto.getPublicKey()`, `encapsulateKey()`, `encapsulateBits()`,
`decapsulateKey()` and `decapsulateBits()`.

Where the spec allows more than upstream's implementation did, de-runtime allows it: AES-GCM tags of 32 to 128 bits and IVs of
any length, ECDSA with any curve and hash pairing, AES-CTR counter lengths of 1 to 128 bits, AES-KW with AES-192, RSA keys below
2048 bits, PKCS#8 v2 envelopes. Signing failures of ECDSA, RSA-PSS and RSASSA-PKCS1-v1_5 are `OperationError`.

### Permissions

Only the kinds that exist here: `read`, `write`, `net`, `env`, `sys`, `run`, `import` (no `ffi`). Missing permissions are
prompted for only when stdin and stderr are terminals; otherwise they are denied. `de-runtime test` never prompts. `--allow-import` is enforced by the CLI's
module loader. The `DENO_PERMISSION_BROKER_PATH` broker is documented in [permission-broker.md](permission-broker.md).

### Command line

`de-runtime run`, `de-runtime eval [-p]` and `de-runtime test [OPTIONS] <FILE|DIR>...` only (`eval` allows all permissions).
`test` runs the `Deno.test` cases of each file in a fresh worker, with one report and one summary, and a `Deno.exit()` ends only the
file that called it. It supports `ignore`, `only`, `each`, steps, the module hooks, `sanitizeExit`, the per-test `permissions`
option and `--filter=<TEXT|/REGEX/>`. Globs, `--parallel`, `--fail-fast`, `--inspect*` and `Deno.bench` are not supported. `--no-lock`, `--no-config` and `--no-check` are
accepted and do nothing; types are stripped, never checked. Remote modules are cached in `$DE_RUNTIME_DIR`, else
`$XDG_CACHE_HOME/de-runtime`, else `~/.cache/de-runtime`. `--inspect*` have no SIGUSR1 activation. `de-runtime --help` lists
all flags and environment variables.
