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

### `Deno.x.crypto.CryptoHasher`

A streaming hash or HMAC (aws-lc `EVP_MD_CTX` / `HMAC_CTX`), which `SubtleCrypto.digest` (one-shot, four SHA algorithms) cannot
be. `Deno.x.crypto` is a frozen, null-prototype namespace like `Deno.x`. It needs no permission.

```ts
type SupportedCryptoAlgorithms =
  | "md5" | "sha1" | "sha224" | "sha256" | "sha384" | "sha512" | "sha512-256"
  | "sha3-224" | "sha3-256" | "sha3-384" | "sha3-512"
  | "ripemd160" | "blake2b256" | "shake128" | "shake256";

class CryptoHasher {
  readonly algorithm: SupportedCryptoAlgorithms;
  /** Length of the digest in bytes. */
  readonly byteLength: number;

  constructor(algorithm: SupportedCryptoAlgorithms, hmacKey?: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>);

  update(input: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>): this;
  copy(): CryptoHasher;

  digest(): Uint8Array<ArrayBuffer>;
  digest<T extends ArrayBufferLike | ArrayBufferView<ArrayBufferLike>>(hashInto: T): T;

  static hash(
    algorithm: SupportedCryptoAlgorithms,
    input: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>,
  ): Uint8Array<ArrayBuffer>;
  static hash<T extends ArrayBufferLike | ArrayBufferView<ArrayBufferLike>>(
    algorithm: SupportedCryptoAlgorithms,
    input: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>,
    hashInto: T,
  ): T;

  static readonly algorithms: readonly SupportedCryptoAlgorithms[];
}
```

```ts
const { CryptoHasher } = Deno.x.crypto;
const hasher = new CryptoHasher("sha256");
for await (const chunk of file.readable) hasher.update(chunk);
const digest = hasher.digest(); // Uint8Array(32)

const mac = new CryptoHasher("sha256", key).update(data).digest();
```

- **Names** are exact and lowercase (`CryptoHasher.algorithms`, a frozen array); anything else (`"SHA-256"`, `"SHA256"`) is a
  `TypeError`. Every input (`update`, `hmacKey`, the input of `static hash`) and `hashInto` is an `ArrayBufferLike | ArrayBufferView`: an `ArrayBuffer`, a
  `SharedArrayBuffer`, a typed array of any element type or a `DataView`, at any offset. Its bytes are used as they are (no copy; a
  `Uint32Array` counts 4 bytes per element). Anything else (a string, a number, a plain array) is a `TypeError`. `hmacKey` may be
  empty (a valid HMAC key); `undefined` means "no HMAC".
  Bytes in a `SharedArrayBuffer` are read and written without synchronization: if another thread modifies them concurrently, the
  digest is of unspecified bytes (no memory-safety impact).
- **`digest()`** returns a fresh `Uint8Array` over its own `ArrayBuffer`. `digest(hashInto)` writes the first `byteLength`
  bytes at the start of `hashInto` (of its viewed range) and returns `hashInto` itself. A `hashInto` shorter than `byteLength` is a
  `TypeError`, thrown before anything is finalized.
  `hashInto === undefined` means "allocate". `static hash` is the same without a hasher object.
- **A plain hasher is reusable**: `digest()` resets it to its initial state (it does not continue: after
  `update("Hello!").digest()`, `update("World!").digest()` is the hash of `"World!"`), like `Bun.CryptoHasher`.
- **An HMAC hasher is consumed by `digest()`**: the context, which holds key-derived state, is zeroed and freed on the spot
  instead of when the garbage collector runs, and later `update`, `copy` and `digest` throw a `TypeError` (`HMAC has been
  consumed and is no longer usable`). `algorithm` and `byteLength` keep working. A `copy()` made before `digest()` is
  independent and unaffected. A `digest(hashInto)` that throws (`hashInto` too small) does not consume the HMAC.
  The runtime cannot zero the caller's own key buffer.
- **`copy()`** is a deep copy of the current state; `update` returns `this` for chaining.
- **XOFs**: `shake128` and `shake256` produce their default length, 16 and 32 bytes (what OpenSSL and Node use); `byteLength`
  is that length and there is no way to ask for another one yet.
- **HMAC is not available** for `ripemd160` and `blake2b256` (aws-lc's HMAC does not accept them) nor for the XOFs: the
  constructor throws a `TypeError`. They work as plain hashes.
- There is no BLAKE2b-512 (aws-lc has none) and no `SHA-512/224`.
- Calls are synchronous; hash a large input in chunks to leave the event loop free.

### `Deno.x.crypto.timingSafeEqual`

```ts
function timingSafeEqual(
  a: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>,
  b: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>,
): boolean;
```

Compares the bytes of `a` and `b` (same input rules as `CryptoHasher`; anything else is a `TypeError`) in time that depends only
on their length, for MACs and tokens (aws-lc `CRYPTO_memcmp`). Different lengths throw a `RangeError` at once, like Node and
Bun: the length is not treated as secret. Empty inputs are equal.

### `Deno.x.hash`

```ts
function crc32(data: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>, seed?: number): number;
function adler32(data: ArrayBufferLike | ArrayBufferView<ArrayBufferLike>, seed?: number): number;
```

Non-cryptographic checksums (never use them for authentication): CRC-32/IEEE (`crc32fast`) and Adler-32 (`simd-adler32`), as
unsigned 32-bit numbers. Input rules are those of `CryptoHasher`. `seed` is the checksum of the data before, to checksum in
chunks: `crc32(b, crc32(a))` equals `crc32(a ++ b)`. It defaults to `0` for CRC-32 and `1` for Adler-32, and is taken modulo 2**32.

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
| `Deno.x.symbols.ref`           | `Worker`, a worker's global scope, `WorkerOptions` (a key) | `() => void`; `boolean` as an option |
| `Deno.x.symbols.unref`         | `Worker`, a worker's global scope | `() => void`                              |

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

**Worker `ref` and `unref`** (the `ref`/`unref` of Bun's `Worker`, the unref of `node:worker_threads`) control whether a worker
keeps the thread that created it alive.

```ts
const worker = new Worker(url, { type: "module", [Deno.x.symbols.ref]: false }); // starts unrefed
worker[Deno.x.symbols.unref](); // the parent may exit while the worker runs
worker[Deno.x.symbols.ref](); // a worker is refed by default
// inside a worker:
self[Deno.x.symbols.unref](); // the worker ends once idle, though it listens for "message"
self[Deno.x.symbols.ref]();
```

- On a `Worker`, a refed worker (the default) keeps the event loop of its parent running until it ends; an unrefed one does not,
  so the process ends when nothing else is pending, and the worker with it. ref and unref are a state, not a counter: the last
  call wins, and repeating one is a no-op. The `WorkerOptions` key takes a boolean (`undefined` means `true`).
- `unref` on a `Worker` also unrefs its control events (`error`, close), not only its messages. A parent that exits because
  nothing else is pending never sees an uncaught error of the worker, or the messages it posted that were not yet delivered.
  Keep the worker refed (or hold the parent open some other way) when the parent must observe how the worker ends.
- In a worker's own global scope (a non-enumerable property of `globalThis`, workers only), `unref` makes the worker end as soon
  as it is idle (no timers, requests or other pending work) even if it has a "message" listener, without `self.close()` or
  `worker.terminate()`. Messages the parent posts after that may be lost. `ref` restores the default.
- A worker that unrefed its parent port ends with a clean exit once idle, as a Node.js worker does after `parentPort.unref()`
  (and as upstream Deno's `node:worker_threads` worker does). The "coding error" panic in `runtime/web_worker.rs` that
  guards a worker loop ending with a refed "message" listener is unchanged.

## Other additions

- **Permission broker signals.** The `run` request of `Deno.kill()` carries a `kill` object (`targetPid`, `signal`, `child`)
  that upstream does not send. See [permission-broker.md](permission-broker.md#signals).
- **`BufferSource` reads.** `Conn.read`, `Stdin.read`, `FsFile.read` and `FsFile.readSync` accept any `BufferSource` (typed
  array, `DataView` or `ArrayBuffer`), where upstream takes a `Uint8Array`, so part of a buffer can be filled without a copy.
  The `Reader` and `ReaderSync` interfaces still take `Uint8Array`.
- **`Deno.version.deRuntime`** is the de-runtime release (`cli/Cargo.toml`, e.g. `2.9.9+post.1`); `Deno.version.deno` stays the
  upstream version the fork implements.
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
- A WebSocket write that the peer never reads (it stays connected but its receive buffer is full) does not keep the
  connection or the process alive: closing the socket aborts pending and queued writes, and the close paths wait for a close
  or ping frame at most 5 s (the closing-handshake timeout). With such a peer the `close` event of a socket that received a
  close frame or timed out idle, and `server.shutdown()`, can take up to 5 s longer; upstream waits for the write forever.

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
