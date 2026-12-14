// Copyright 2018-2026 the Deno authors. MIT license.

// This module is intentionally thin: every WebCrypto algorithm body
// (`SubtleCrypto.{digest,encrypt,decrypt,sign,verify,deriveBits,deriveKey,
// importKey,exportKey,wrapKey,unwrapKey,generateKey,supports}`,
// and the `Crypto.{getRandomValues,randomUUID,subtle}` members) is
// implemented natively on the cppgc-wrapped Rust classes in
// `ext/crypto/{crypto,subtle_crypto,crypto_key}.rs` and the per-algorithm
// modules they delegate to. What remains in JS is bookkeeping the v8 layer
// requires us to do outside cppgc: the privateCustomInspect decoration on
// the three prototypes, the lazy minting of the `Crypto` / `SubtleCrypto`
// singletons (cppgc allocations can't run at snapshot-build time), the
// structured-clone resurrection callback, and the small `deriveBits`
// forwarder that gives the spec-mandated `Function.length === 2`.

import { core, primordials } from "ext:core/mod.js";
import {
  Crypto,
  CryptoHasher as NativeCryptoHasher,
  CryptoKey,
  op_crypto_is_seeded,
  op_crypto_random_uuid_batch,
  op_crypto_timing_safe_equal,
  op_hash_adler32,
  op_hash_crc32,
  SubtleCrypto,
} from "ext:core/ops";
const {
  FunctionPrototypeCall,
  ObjectAssign,
  ObjectFreeze,
  ObjectDefineProperty,
  ObjectPrototypeIsPrototypeOf,
  SafeArrayIterator,
  StringPrototypeSlice,
  Symbol,
  SymbolFor,
} = primordials;

import { markNotSerializable } from "ext:deno_web/00_not_serializable.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  type BufferSource,
  bufferSourceAsUint8Array,
} from "ext:deno_web/00_infra.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
// Brands WebCrypto CryptoKeys; handed to Rust by `Crypto.registerSymbols`.
const kKeyObject = Symbol("kKeyObject");

type Inspect = (value: unknown, options?: unknown) => string;

// op2-generated interface constructors expose the macro's internal
// new-target signal (`_: bool`) as a formal parameter, giving the
// constructor's `.length` a value of 1. Per Web IDL, the interface
// object's `.length` is the minimum-overload required-argument count -- 0
// for all three classes (`Crypto`, `CryptoKey`, `SubtleCrypto` have no
// constructor exposed). Also pin the `prototype` slot to non-writable:
// V8's FunctionTemplate-derived constructors default to a writable
// prototype, but Web IDL requires
// `{ writable: false, enumerable: false, configurable: false }`. The
// `configurable: false` slot is already set, and ECMAScript permits
// downgrading `writable: true -> false` on a non-configurable property.
function applyWebIdlInterfaceShape(interface_: object) {
  ObjectDefineProperty(interface_, "length", {
    __proto__: null,
    value: 0,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  ObjectDefineProperty(interface_, "prototype", {
    __proto__: null,
    writable: false,
  });
}

// `CryptoKey` is the cppgc-wrapped Rust class imported above; the `type`,
// `extractable`, `usages` and `algorithm` getters and the underlying state
// all live in Rust (`ext/crypto/crypto_key.rs`). The JS shim only attaches
// the `Deno.privateCustomInspect` symbol to the prototype.
const CryptoKeyPrototype = CryptoKey.prototype;
ObjectDefineProperty(
  CryptoKeyPrototype,
  SymbolFor("Deno.privateCustomInspect"),
  {
    __proto__: null,
    value: function (this: object, inspect: Inspect, inspectOptions: unknown) {
      return inspect(
        createFilteredInspectProxy({
          object: this,
          evaluate: ObjectPrototypeIsPrototypeOf(CryptoKeyPrototype, this),
          keys: ["type", "extractable", "algorithm", "usages"],
        }),
        inspectOptions,
      );
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
);
webidl.configureInterface(CryptoKey);
applyWebIdlInterfaceShape(CryptoKey);

// Structured-clone resurrection. The host-object brand stamped onto every
// CryptoKey by `make_crypto_key` (`ext/crypto/make_key.rs`) returns a
// snapshot with shape `{ type: "CryptoKey", keyType, extractable, usages,
// algorithm, keyData }`; the static method `CryptoKey.fromCloneData(data)`
// (`ext/crypto/node_interop.rs::from_clone_data`) parses the snapshot back
// into a freshly-minted cppgc instance.
core.registerCloneableResource("CryptoKey", (data: unknown) =>
  CryptoKey.fromCloneData(data),
);

// `SubtleCrypto.prototype.deriveBits` is a cppgc method declared with three
// formal params (`algorithm`, `baseKey`, `length`). The op2 macro has no
// way to declare an *optional* param while keeping the macro-level
// minimum-arg check, so we cannot use `#[required(2)]` (it would also cap
// the `Function.length` slot to 2 and route through `async_op_2`, which
// silently drops the third user argument before it reaches Rust -- see
// `setUpAsyncStub` in `libs/core/00_infra.js`). The spec (and WebIDL idl
// harness) requires `Function.length === 2` for
// `deriveBits(AlgorithmIdentifier, CryptoKey, optional unsigned long?)`,
// so wrap the cppgc method in a small forwarder whose declared params
// give it `length === 2` (the `length` default doesn't count) and
// explicitly pass all three args through.
const SubtleCryptoPrototype = SubtleCrypto.prototype;
const cppgcDeriveBits = SubtleCryptoPrototype.deriveBits;
const deriveBitsForwarder = {
  async deriveBits(
    this: unknown,
    algorithm: unknown,
    baseKey: unknown,
    length: unknown = undefined,
  ) {
    return await FunctionPrototypeCall(
      cppgcDeriveBits,
      this,
      algorithm,
      baseKey,
      length,
    );
  },
}.deriveBits;
ObjectDefineProperty(SubtleCryptoPrototype, "deriveBits", {
  __proto__: null,
  value: deriveBitsForwarder,
  writable: true,
  enumerable: true,
  configurable: true,
});

// The WebCrypto spec declares `importKey` and `unwrapKey`
// as returning Promises. The cppgc
// impls (`subtle_crypto.rs`) run their bodies synchronously because the
// per-algorithm work is bounded (no IO, no large key derivation off-CPU),
// but a sync error path would propagate to JS as a synchronous `throw`.
// That breaks `assertRejects` callers in the test suite and any
// `.catch()`-only consumer. The async wrappers below coerce both the
// success and error paths through a Promise, matching the legacy JS
// async-fn shape.
function makeAsyncForwarder(name: string, methodName: string, arity: number) {
  const cppgc = (
    SubtleCryptoPrototype as unknown as Record<
      string,
      (...args: unknown[]) => unknown
    >
  )[methodName]!;
  // The `name` parameter is captured in the wrapper's `Function.name`
  // slot via a property assignment because async-arrow `function.name`
  // would otherwise be `"makeAsyncForwarder"` from the surrounding fn.
  const wrapper = {
    async [methodName](this: unknown, ...args: unknown[]) {
      // `await` keeps `dlint require-await` happy and is a no-op when the
      // underlying cppgc method returns a non-thenable (the WebCrypto
      // surface guarantees a CryptoKey/array/dict, not a Promise).
      return await FunctionPrototypeCall(
        cppgc,
        this,
        ...new SafeArrayIterator(args),
      );
    },
  }[methodName];
  // `Function.length` of `(...args) => ...` is 0, but the WebIDL idl-harness
  // test (`SubtleCrypto interface: operation <name>(...)`) requires it to
  // match the operation's required-argument count per the spec.
  ObjectDefineProperty(wrapper, "length", {
    __proto__: null,
    value: arity,
    configurable: true,
  });
  ObjectDefineProperty(SubtleCryptoPrototype, name, {
    __proto__: null,
    value: wrapper,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}
// Per WebCrypto spec, every SubtleCrypto method returns a Promise. The
// op2-generated dispatchers invoke `WebIdlConverter`s synchronously before
// the async body runs, so a converter-level throw (`TypeError: Missing
// 'modulusLength'`, `Unrecognized algorithm`, etc.) reaches the call site
// as a synchronous exception. WPT's `promise_rejects_dom` wraps the call
// in `fn.call(undefined)`, which then surfaces the throw as
// `TypeError: Failed to execute 'call' on 'SubtleCrypto': ...` -- a wrong
// shape compared to the spec's "rejected promise". Forward every method
// through `async` so the throw becomes a Promise rejection.
// The third argument is the required-arg count from the WebCrypto IDL,
// applied to the wrapper's `Function.length` for idlharness compliance.
makeAsyncForwarder("digest", "digest", 2);
makeAsyncForwarder("encrypt", "encrypt", 3);
makeAsyncForwarder("decrypt", "decrypt", 3);
makeAsyncForwarder("sign", "sign", 3);
makeAsyncForwarder("verify", "verify", 4);
makeAsyncForwarder("deriveKey", "deriveKey", 5);
makeAsyncForwarder("importKey", "importKey", 5);
makeAsyncForwarder("exportKey", "exportKey", 2);
makeAsyncForwarder("generateKey", "generateKey", 3);
makeAsyncForwarder("wrapKey", "wrapKey", 4);
makeAsyncForwarder("unwrapKey", "unwrapKey", 7);

// `SubtleCrypto`'s prototype keeps a single privateCustomInspect helper so
// `Deno.inspect(crypto.subtle)` prints `SubtleCrypto {}` rather than the
// internal cppgc shape.
ObjectAssign(SubtleCryptoPrototype, {
  [SymbolFor("Deno.privateCustomInspect")](
    this: object,
    inspect: Inspect,
    inspectOptions: unknown,
  ) {
    return `${this.constructor.name} ${inspect({}, inspectOptions)}`;
  },
});

webidl.configureInterface(SubtleCrypto);
applyWebIdlInterfaceShape(SubtleCrypto);

// The `SubtleCrypto` singleton (reachable as `globalThis.crypto.subtle`) is
// minted lazily: `SubtleCrypto.create()` (a static method on the cppgc
// class) allocates the cppgc-wrapped instance, because the cppgc heap
// isn't attached to the V8 isolate at snapshot-build time. The first
// runtime read of `crypto.subtle` calls `getSubtleSingleton`, which also
// stamps the `webidl.brand` symbol onto the instance so the
// `assertBranded` checks at the top of every method body pass. The same
// call hands `webidl.brand` and `kKeyObject` to Rust so freshly-minted
// `CryptoKey`s carry both brands.
let subtleSingleton: object | undefined;
function getSubtleSingleton() {
  if (subtleSingleton === undefined) {
    Crypto.registerSymbols(webidl.brand, kKeyObject);
    const subtle = SubtleCrypto.create();
    subtleSingleton = subtle;
    subtle[webidl.brand] = webidl.brand;
  }
  return subtleSingleton;
}

// `Crypto` is the cppgc-wrapped Rust class imported above. `getRandomValues`
// and the `subtle` getter are implemented natively in `crypto.rs`. The normal
// `randomUUID` path batches complete UUID strings so calls after a refill stay
// in JS; seeded runtimes use the native method to preserve exact RNG call order.
const CryptoPrototype = Crypto.prototype;
const cppgcRandomUUID = CryptoPrototype.randomUUID;

const UUID_STRING_BYTES = 36;
const UUID_BATCH_SIZE = 128;
let uuidBatchData: string;
let uuidBatch = UUID_BATCH_SIZE;

function randomUUID(this: unknown) {
  if (this !== cryptoSingleton || usesSeededRng) {
    return FunctionPrototypeCall(cppgcRandomUUID, this);
  }
  if (uuidBatch === UUID_BATCH_SIZE) {
    uuidBatchData = op_crypto_random_uuid_batch();
    uuidBatch = 0;
  }
  const start = uuidBatch++ * UUID_STRING_BYTES;
  return StringPrototypeSlice(uuidBatchData, start, start + UUID_STRING_BYTES);
}

ObjectDefineProperty(CryptoPrototype, "randomUUID", {
  __proto__: null,
  value: randomUUID,
  writable: true,
  enumerable: true,
  configurable: true,
});
ObjectDefineProperty(CryptoPrototype, SymbolFor("Deno.privateCustomInspect"), {
  __proto__: null,
  value: function (this: object, inspect: Inspect, inspectOptions: unknown) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(CryptoPrototype, this),
        keys: ["subtle"],
      }),
      inspectOptions,
    );
  },
  enumerable: false,
  configurable: true,
  writable: true,
});
webidl.configureInterface(Crypto);
markNotSerializable(Crypto.prototype);
markNotSerializable(SubtleCrypto.prototype);
applyWebIdlInterfaceShape(Crypto);

let cryptoSingleton: object | undefined;
let usesSeededRng = false;
function getCryptoSingleton() {
  if (cryptoSingleton === undefined) {
    const crypto = Crypto.create(getSubtleSingleton());
    cryptoSingleton = crypto;
    usesSeededRng = op_crypto_is_seeded();
    // Stamp the WebIDL brand so `Reflect.getPrototypeOf(crypto)` and
    // the IDL `Crypto interface: operation randomUUID()` invariants
    // resolve through the same brand-check path as `SubtleCrypto`.
    crypto[webidl.brand] = webidl.brand;
  }
  return cryptoSingleton;
}

// `Deno.x.crypto.CryptoHasher`: a JS class over the native streaming hasher
// of `ext/crypto/hasher.rs` (a cppgc object that owns the aws-lc context and
// frees it when it is collected, or at once for a consumed HMAC). The class
// turns every input (any BufferSource) into a `Uint8Array` over the same
// bytes, so the native side only ever sees a real `Uint8Array` and its
// `update` can be a fast call, whose `#[buffer]` argument does not check
// the element type. The supported algorithms are the table `ALGORITHMS` in
// `hasher.rs`; the smoke test `tests/smoke/crypto_hasher.js` checks that the
// two agree.

// `Deno.x.crypto.timingSafeEqual`: a fast op over both byte strings.
function timingSafeEqual(a: unknown, b: unknown): boolean {
  return op_crypto_timing_safe_equal(
    bufferSourceAsUint8Array(a),
    bufferSourceAsUint8Array(b),
  );
}

// `Deno.x.hash.crc32` / `adler32`: the seed is the checksum of the data before
// (CRC-32 starts at 0, Adler-32 at 1); it is taken modulo 2**32.
function crc32(data: unknown, seed?: number): number {
  return op_hash_crc32(bufferSourceAsUint8Array(data), (seed ?? 0) >>> 0);
}

function adler32(data: unknown, seed?: number): number {
  return op_hash_adler32(bufferSourceAsUint8Array(data), (seed ?? 1) >>> 0);
}

// Hands the native hasher of `copy()` to the constructor.
let adopting: unknown;

interface NativeHasher {
  readonly byteLength: number;
  update(input: Uint8Array): void;
  copy(): NativeHasher;
  digest(hashInto: Uint8Array | undefined): Uint8Array;
}

class CryptoHasher {
  #native: NativeHasher;
  #algorithm: string;
  #byteLength: number;

  constructor(algorithm: string, hmacKey?: BufferSource) {
    if (adopting !== undefined) {
      this.#native = adopting as NativeHasher;
      adopting = undefined;
    } else {
      this.#native = new NativeCryptoHasher(
        algorithm,
        hmacKey === undefined ? undefined : bufferSourceAsUint8Array(hmacKey),
      );
    }
    this.#algorithm = algorithm;
    // eslint-disable-next-line deno-internal/prefer-primordials -- the cppgc hasher's own getter, not ArrayBuffer's
    this.#byteLength = this.#native.byteLength;
  }

  get algorithm(): string {
    return this.#algorithm;
  }

  get byteLength(): number {
    return this.#byteLength;
  }

  // `CryptoHasher { algorithm: "sha256", byteLength: 32 }`. The prototype
  // itself (or another object inheriting from it) shows the getters unevaluated.
  [SymbolFor("Deno.privateCustomInspect")](
    inspect: Inspect,
    inspectOptions: unknown,
  ): string {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: #algorithm in this,
        keys: ["algorithm", "byteLength"],
      }),
      inspectOptions,
    );
  }

  update(input: BufferSource): this {
    this.#native.update(bufferSourceAsUint8Array(input));
    return this;
  }

  copy(): CryptoHasher {
    adopting = this.#native.copy();
    return new CryptoHasher(this.#algorithm);
  }

  digest<T extends BufferSource>(hashInto?: T): Uint8Array | T {
    if (hashInto === undefined) return this.#native.digest(undefined);
    this.#native.digest(bufferSourceAsUint8Array(hashInto));
    return hashInto;
  }

  static hash<T extends BufferSource>(
    algorithm: string,
    input: BufferSource,
    hashInto?: T,
  ): Uint8Array | T {
    const bytes = bufferSourceAsUint8Array(input);
    if (hashInto === undefined) {
      return NativeCryptoHasher.hash(algorithm, bytes, undefined);
    }
    NativeCryptoHasher.hash(
      algorithm,
      bytes,
      bufferSourceAsUint8Array(hashInto),
    );
    return hashInto;
  }
}
ObjectDefineProperty(CryptoHasher, "algorithms", {
  __proto__: null,
  value: ObjectFreeze([
    "md5",
    "sha1",
    "sha224",
    "sha256",
    "sha384",
    "sha512",
    "sha512-256",
    "sha3-224",
    "sha3-256",
    "sha3-384",
    "sha3-512",
    "ripemd160",
    "blake2b256",
    "shake128",
    "shake256",
  ]),
  writable: false,
  enumerable: false,
  configurable: false,
});

// Bridge functions for Node.js KeyObject interop -- thin trampolines onto
// the cppgc static methods declared on the `CryptoKey` class in
// `ext/crypto/crypto_key.rs` (which delegate to `node_interop.rs`).
function cryptoKeyExportNodeKeyMaterial(cryptoKey: unknown) {
  return CryptoKey.exportNodeMaterial(cryptoKey);
}

function importCryptoKeySync(
  format: unknown,
  keyData: unknown,
  algorithm: unknown,
  extractable: unknown,
  usages: unknown,
) {
  return CryptoKey.importSync(format, keyData, algorithm, extractable, usages);
}

export {
  adler32,
  crc32,
  Crypto,
  CryptoHasher,
  CryptoKey,
  cryptoKeyExportNodeKeyMaterial,
  getCryptoSingleton,
  importCryptoKeySync,
  SubtleCrypto,
  timingSafeEqual,
};
