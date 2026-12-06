/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
const { CryptoHasher } = Deno.x.crypto;
const enc = new TextEncoder();
const hex = (b) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg}: ${actual} !== ${expected}`);
}
function throws(name, fn, ctor = TypeError) {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof ctor)) throw new Error(`${name}: wrong error ${e}`);
    return e;
  }
  throw new Error(`${name}: did not throw`);
}

// Known answers (Python hashlib) for the empty message and "abc".
const vectors = {
  md5: {
    empty: "d41d8cd98f00b204e9800998ecf8427e",
    abc: "900150983cd24fb0d6963f7d28e17f72",
  },
  sha1: {
    empty: "da39a3ee5e6b4b0d3255bfef95601890afd80709",
    abc: "a9993e364706816aba3e25717850c26c9cd0d89d",
  },
  sha224: {
    empty: "d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f",
    abc: "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7",
  },
  sha256: {
    empty: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    abc: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  },
  sha384: {
    empty:
      "38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b",
    abc: "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
  },
  sha512: {
    empty:
      "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
    abc: "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
  },
  "sha512-256": {
    empty: "c672b8d1ef56ed28ab87c3622c5114069bdd3ad7b8f9737498d0c01ecef0967a",
    abc: "53048e2681941ef99b2e29b76b4c7dabe4c2d0c634fc6d46e0e2f13107e7af23",
  },
  "sha3-224": {
    empty: "6b4e03423667dbb73b6e15454f0eb1abd4597f9a1b078e3f5b5a6bc7",
    abc: "e642824c3f8cf24ad09234ee7d3c766fc9a3a5168d0c94ad73b46fdf",
  },
  "sha3-256": {
    empty: "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
    abc: "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  },
  "sha3-384": {
    empty:
      "0c63a75b845e4f7d01107d852e4c2485c51a50aaaa94fc61995e71bbee983a2ac3713831264adb47fb6bd1e058d5f004",
    abc: "ec01498288516fc926459f58e2c6ad8df9b473cb0fc08c2596da7cf0e49be4b298d88cea927ac7f539f1edf228376d25",
  },
  "sha3-512": {
    empty:
      "a69f73cca23a9ac5c8b567dc185a756e97c982164fe25859e0d1dcc1475c80a615b2123af1f5f94c11e3e9402c3ac558f500199d95b6d3e301758586281dcd26",
    abc: "b751850b1a57168a5693cd924b6b096e08f621827444f70d884f5d0240d2712e10e116e9192af3c91a7ec57647e3934057340b4cf408d5a56592f8274eec53f0",
  },
  ripemd160: {
    empty: "9c1185a5c5e9fc54612808977ee8f548b2258d31",
    abc: "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc",
  },
  blake2b256: {
    empty: "0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8",
    abc: "bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319",
  },
  shake128: {
    empty: "7f9c2ba4e88f827d616045507605853e",
    abc: "5881092dd818bf5cf8a3ddb793fbcba7",
  },
  shake256: {
    empty: "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f",
    abc: "483366601360a8771c6863080cc4114d8db44530f8f1e1ee4f94ea37e78b5739",
  },
};
// Block sizes, to build HMAC from the plain hash as an independent check.
const blockSize = {
  md5: 64,
  sha1: 64,
  sha224: 64,
  sha256: 64,
  ripemd160: 64,
  sha384: 128,
  sha512: 128,
  "sha512-256": 128,
  blake2b256: 128,
  "sha3-224": 144,
  "sha3-256": 136,
  "sha3-384": 104,
  "sha3-512": 72,
};
// aws-lc's HMAC has no RIPEMD-160 or BLAKE2b, and an XOF has no HMAC.
const noHmac = new Set(["ripemd160", "blake2b256", "shake128", "shake256"]);

eq(
  JSON.stringify(CryptoHasher.algorithms),
  JSON.stringify(Object.keys(vectors)),
  "algorithms",
);
assert(Object.isFrozen(CryptoHasher.algorithms), "algorithms is frozen");
assert(Object.isFrozen(Deno.x.crypto), "Deno.x.crypto is frozen");

function referenceHmac(algorithm, key, data) {
  const block = blockSize[algorithm];
  if (key.length > block) key = CryptoHasher.hash(algorithm, key);
  const k = new Uint8Array(block);
  k.set(key);
  const inner = new CryptoHasher(algorithm)
    .update(k.map((b) => b ^ 0x36))
    .update(data)
    .digest();
  return new CryptoHasher(algorithm)
    .update(k.map((b) => b ^ 0x5c))
    .update(inner)
    .digest();
}

for (const algorithm of CryptoHasher.algorithms) {
  const v = vectors[algorithm];
  const h = new CryptoHasher(algorithm);
  eq(h.algorithm, algorithm, `${algorithm}: algorithm`);
  eq(h.byteLength, v.abc.length / 2, `${algorithm}: byteLength`);
  const out = h.digest();
  assert(
    out instanceof Uint8Array && out.buffer instanceof ArrayBuffer,
    "fresh Uint8Array",
  );
  assert(
    out.byteOffset === 0 && out.buffer.byteLength === out.length,
    "own buffer",
  );
  eq(hex(out), v.empty, `${algorithm}: empty`);
  // Streaming in pieces, chained.
  eq(
    hex(h.update(enc.encode("a")).update(enc.encode("bc")).digest()),
    v.abc,
    `${algorithm}: streaming (and reuse after digest)`,
  );
  eq(
    hex(CryptoHasher.hash(algorithm, enc.encode("abc"))),
    v.abc,
    `${algorithm}: static hash`,
  );

  if (noHmac.has(algorithm)) {
    throws(
      `${algorithm}: hmac`,
      () => new CryptoHasher(algorithm, enc.encode("k")),
    );
    continue;
  }
  const data = enc.encode("what do ya want for nothing?");
  const key = enc.encode("Jefe");
  const mac = new CryptoHasher(algorithm, key).update(data);
  const expected = hex(referenceHmac(algorithm, key, data));
  eq(hex(mac.digest()), expected, `${algorithm}: hmac`);
  // A key longer than the block size is hashed first.
  const longKey = new Uint8Array(blockSize[algorithm] + 7).fill(0xaa);
  eq(
    hex(new CryptoHasher(algorithm, longKey).update(data).digest()),
    hex(referenceHmac(algorithm, longKey, data)),
    `${algorithm}: hmac, long key`,
  );
  // An empty key is a valid HMAC key.
  eq(
    hex(new CryptoHasher(algorithm, new Uint8Array(0)).update(data).digest()),
    hex(referenceHmac(algorithm, new Uint8Array(0), data)),
    `${algorithm}: hmac, empty key`,
  );
}

// RFC 4231 (test case 2), RFC 2202 (test case 2).
for (const [algorithm, mac] of Object.entries({
  md5: "750c783e6ab0b503eaa86e310a5db738",
  sha1: "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79",
  sha224: "a30e01098bc6dbbf45690f3a7e9e6d0f8bbea2a39e6148008fd05e44",
  sha256: "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
  sha384:
    "af45d2e376484031617f78d2b58a6b1b9c7ef464f5a01b47e42ec3736322445e8e2240ca5e69e2c78b3239ecfab21649",
  sha512:
    "164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737",
})) {
  eq(
    hex(
      new CryptoHasher(algorithm, enc.encode("Jefe"))
        .update(enc.encode("what do ya want for nothing?"))
        .digest(),
    ),
    mac,
    `${algorithm}: RFC vector`,
  );
}

// Plain hashers reset on digest(); a copy is independent and snapshots the current state.
{
  const h = new CryptoHasher("sha256");
  h.update(enc.encode("Hello!"));
  const snapshot = h.copy();
  h.digest();
  eq(
    hex(h.update(enc.encode("World!")).digest()),
    hex(CryptoHasher.hash("sha256", enc.encode("World!"))),
    "reuse equals fresh",
  );
  eq(
    hex(snapshot.update(enc.encode("World!")).digest()),
    hex(CryptoHasher.hash("sha256", enc.encode("Hello!World!"))),
    "copy keeps state",
  );
  eq(snapshot.copy().algorithm, "sha256", "copy algorithm");
  eq(snapshot.copy().byteLength, 32, "copy byteLength");
  const again = snapshot.copy();
  snapshot.update(enc.encode("x"));
  eq(
    hex(again.digest()),
    hex(new CryptoHasher("sha256").digest()),
    "copy after digest",
  );
}

// An HMAC hasher is consumed by digest(); a copy made before is not.
{
  const key = enc.encode("key");
  const h = new CryptoHasher("sha256", key).update(enc.encode("data"));
  const copy = h.copy();
  const first = hex(h.digest());
  for (const [name, fn] of [
    ["digest", () => h.digest()],
    ["update", () => h.update(enc.encode("x"))],
    ["copy", () => h.copy()],
  ]) {
    const e = throws(`consumed ${name}`, fn);
    eq(
      e.message,
      "HMAC has been consumed and is no longer usable",
      `consumed ${name} message`,
    );
  }
  eq(h.algorithm, "sha256", "algorithm after consume");
  eq(h.byteLength, 32, "byteLength after consume");
  eq(hex(copy.digest()), first, "copy of an HMAC");
  throws("copy consumed too", () => copy.digest());
}

// Inputs: any BufferSource (ArrayBuffer, SharedArrayBuffer, typed array of any kind, DataView, at any
// offset). The JS class turns it into a Uint8Array over the same bytes, so the native `update` can be a
// fast call and gives the same answers whether the call site is cold or hot.
{
  const expected = vectors.sha256.abc;
  const padded = new Uint8Array(10);
  padded.set(enc.encode("abc"), 3);
  const shared = new SharedArrayBuffer(10);
  new Uint8Array(shared).set(enc.encode("abc"), 3);
  const sharedKey = new Uint8Array(new SharedArrayBuffer(3));
  sharedKey.set(enc.encode("abc"));
  // 12 bytes "abc" + 9 zeros viewed as Uint32Array/DataView at an offset
  const wide = new Uint8Array(16);
  wide.set(enc.encode("abc"), 4);
  const kinds = [
    new Uint8Array(padded.buffer, 3, 3),
    new Uint8Array(shared, 3, 3),
    enc.encode("abc"),
    new Uint8Array(sharedKey.buffer),
    sharedKey.buffer,
    enc.encode("abc").buffer,
    new DataView(padded.buffer, 3, 3),
    new DataView(shared, 3, 3),
    new Int8Array(padded.buffer, 3, 3),
    new Uint8ClampedArray(padded.buffer, 3, 3),
  ];
  for (const view of kinds) {
    const name = view.constructor.name;
    eq(
      hex(new CryptoHasher("sha256").update(view).digest()),
      expected,
      `update ${name}`,
    );
    eq(hex(CryptoHasher.hash("sha256", view)), expected, `static ${name}`);
    eq(
      hex(new CryptoHasher("sha256", view).update(enc.encode("x")).digest()),
      hex(referenceHmac("sha256", enc.encode("abc"), enc.encode("x"))),
      `hmac key ${name}`,
    );
  }
  // Multi-byte elements count their bytes, not their length.
  const u32 = new Uint32Array(wide.buffer, 4, 3);
  eq(
    hex(new CryptoHasher("sha256").update(u32).digest()),
    hex(CryptoHasher.hash("sha256", new Uint8Array(wide.buffer, 4, 12))),
    "Uint32Array counts bytes",
  );
  eq(
    hex(CryptoHasher.hash("sha256", new Float64Array(2))),
    hex(CryptoHasher.hash("sha256", new Uint8Array(16))),
    "Float64Array counts bytes",
  );
  eq(
    hex(CryptoHasher.hash("sha256", new BigUint64Array(1))),
    hex(CryptoHasher.hash("sha256", new Uint8Array(8))),
    "BigUint64Array counts bytes",
  );
  for (const empty of [
    new Uint8Array(0),
    new Uint8Array(new SharedArrayBuffer(0)),
    new ArrayBuffer(0),
    new DataView(new ArrayBuffer(0)),
    new Float32Array(0),
  ]) {
    eq(
      hex(new CryptoHasher("sha256").update(empty).digest()),
      vectors.sha256.empty,
      "empty update",
    );
    eq(
      hex(CryptoHasher.hash("sha256", empty)),
      vectors.sha256.empty,
      "empty hash",
    );
  }
  // The same answers once the call site is hot (V8 switches to the fast call).
  const zeros = hex(CryptoHasher.hash("sha256", new Uint8Array(1)));
  for (const [label, make] of [
    ["Uint8Array", () => new Uint8Array(1)],
    ["shared Uint8Array", () => new Uint8Array(new SharedArrayBuffer(1))],
    ["ArrayBuffer", () => new ArrayBuffer(1)],
    ["SharedArrayBuffer", () => new SharedArrayBuffer(1)],
    ["DataView", () => new DataView(new ArrayBuffer(1))],
    ["Int8Array", () => new Int8Array(1)],
    ["Uint8ClampedArray", () => new Uint8ClampedArray(1)],
  ]) {
    const h = new CryptoHasher("sha256");
    for (let i = 0; i < 50000; i++) h.update(make());
    const once = new CryptoHasher("sha256").update(make()).digest();
    eq(hex(once), zeros, `hot update(${label}) one byte`);
    const ref = new CryptoHasher("sha256");
    const one = new Uint8Array(1);
    for (let i = 0; i < 50000; i++) ref.update(one);
    eq(hex(h.digest()), hex(ref.digest()), `hot update(${label})`);
  }
  // Hot, a wrong type still throws (the class checks before the fast call).
  {
    const h = new CryptoHasher("sha256");
    let threw = 0;
    for (let i = 0; i < 50000; i++) {
      try {
        h.update(i % 2 ? 5 : [1]);
      } catch {
        threw++;
      }
    }
    eq(threw, 50000, "hot update(non-buffer) throws");
  }
  // Anything that is not a BufferSource is a TypeError, even what `new Uint8Array(x)` would take
  // (a number: that many zeros; an array or a string: copied or empty).
  for (const bad of [
    "abc",
    5,
    null,
    undefined,
    {},
    [1, 2, 3],
    { length: 3, buffer: new ArrayBuffer(3) },
  ]) {
    const name = bad?.constructor?.name ?? String(bad);
    throws(`update(${name})`, () => new CryptoHasher("sha256").update(bad));
    throws(`hash(${name})`, () => CryptoHasher.hash("sha256", bad));
    if (bad !== undefined) {
      // undefined means "no HMAC"
      throws(`hmacKey ${name}`, () => new CryptoHasher("sha256", bad));
    }
  }
}

// digest(hashInto): any BufferSource, written at the view's offset, the same object back.
{
  const expected = vectors.sha256.abc;
  const backing = new Uint8Array(40).fill(0xee);
  const into = new Uint8Array(backing.buffer, 4, 34);
  const h = new CryptoHasher("sha256").update(enc.encode("abc"));
  assert(h.digest(into) === into, "returns hashInto");
  eq(hex(into.subarray(0, 32)), expected, "hashInto content");
  assert(
    into[32] === 0xee &&
      into[33] === 0xee &&
      backing[3] === 0xee &&
      backing[38] === 0xee,
    "no write beyond byteLength",
  );
  const shared = new Uint8Array(new SharedArrayBuffer(32));
  assert(
    CryptoHasher.hash("sha256", enc.encode("abc"), shared) === shared,
    "static hashInto, shared",
  );
  eq(hex(shared), expected, "static hashInto content");
  // Other BufferSources do too, and the object given is the object returned.
  for (const make of [
    () => new DataView(new ArrayBuffer(32)),
    () => new Uint8ClampedArray(32),
    () => new Int8Array(32),
    () => new Uint32Array(8),
    () => new BigUint64Array(4),
    () => new Float32Array(8),
    () => new Float64Array(4),
    () => new ArrayBuffer(32),
    () => new SharedArrayBuffer(32),
  ]) {
    const target = make();
    const name = target.constructor.name;
    assert(
      new CryptoHasher("sha256").update(enc.encode("abc")).digest(target) ===
        target,
      `digest(${name}) returns it`,
    );
    const viaStatic = make();
    assert(
      CryptoHasher.hash("sha256", enc.encode("abc"), viaStatic) === viaStatic,
      `hash(${name}) returns it`,
    );
    for (const got of [target, viaStatic]) {
      const bytes = ArrayBuffer.isView(got)
        ? new Uint8Array(got.buffer, got.byteOffset, got.byteLength)
        : new Uint8Array(got);
      eq(hex(bytes), expected, `hashInto ${name} content`);
    }
  }
  // Anything else is a TypeError, and a rejected hashInto leaves the state alone.
  h.update(enc.encode("abc"));
  for (const bad of [null, "x", {}, 32, [0, 0, 0]]) {
    throws(`hashInto ${bad?.constructor?.name}`, () => h.digest(bad));
    throws(`static hashInto ${bad?.constructor?.name}`, () =>
      CryptoHasher.hash("sha256", enc.encode("abc"), bad),
    );
  }
  eq(hex(h.digest()), expected, "rejected hashInto keeps the state");
  // Too small: throws, and keeps the state (plain hasher and HMAC alike).
  const small = new Uint8Array(31);
  const plain = new CryptoHasher("sha256").update(enc.encode("abc"));
  throws("small hashInto", () => plain.digest(small));
  assert(
    small.every((b) => b === 0),
    "small buffer untouched",
  );
  eq(hex(plain.digest()), expected, "plain hasher keeps its state");
  const hmac = new CryptoHasher("sha256", enc.encode("k")).update(
    enc.encode("abc"),
  );
  throws("small hashInto, hmac", () => hmac.digest(small));
  eq(
    hex(hmac.digest()),
    hex(referenceHmac("sha256", enc.encode("k"), enc.encode("abc"))),
    "hmac not consumed by a failed digest",
  );
  throws("static small hashInto", () =>
    CryptoHasher.hash("sha256", enc.encode("abc"), small),
  );
  throws("small ArrayBuffer hashInto", () => h.digest(new ArrayBuffer(31)));
  throws("hashInto null", () => h.digest(null));
  // A larger buffer only gets byteLength bytes.
  const big = new Uint8Array(64).fill(1);
  new CryptoHasher("md5").digest(big);
  assert(
    big.subarray(16).every((b) => b === 1),
    "md5 into a big buffer",
  );
  // hashInto given as undefined means "allocate".
  assert(
    new CryptoHasher("md5").digest(undefined).length === 16,
    "digest(undefined)",
  );
}

// Construction errors.
throws("unknown algorithm", () => new CryptoHasher("sha-256"));
throws("case matters", () => new CryptoHasher("SHA256"));
throws("not a string", () => new CryptoHasher(256));
throws("no arguments", () => new CryptoHasher());
throws("static unknown", () => CryptoHasher.hash("nope", new Uint8Array(0)));
throws("call without new", () => CryptoHasher("sha256"));
throws("brand check", () =>
  CryptoHasher.prototype.update.call({}, new Uint8Array(0)),
);
for (const name of ["algorithm", "byteLength"]) {
  throws(`brand check ${name}`, () =>
    Reflect.get(CryptoHasher.prototype, name, {}),
  );
}
throws("brand check copy", () => CryptoHasher.prototype.copy.call({}));
throws("brand check digest", () => CryptoHasher.prototype.digest.call({}));

// Inspection shows the algorithm and the digest length.
eq(
  Deno.inspect(new CryptoHasher("sha256")),
  'CryptoHasher { algorithm: "sha256", byteLength: 32 }',
  "inspect",
);
eq(
  Deno.inspect(new CryptoHasher("shake128", undefined).copy()),
  'CryptoHasher { algorithm: "shake128", byteLength: 16 }',
  "inspect copy",
);
eq(
  Deno.inspect(new CryptoHasher("md5", new Uint8Array(1))),
  'CryptoHasher { algorithm: "md5", byteLength: 16 }',
  "inspect hmac",
);
Deno.inspect(CryptoHasher.prototype); // does not throw

// Large input in many updates equals one shot.
{
  const big = new Uint8Array(1 << 20).map((_, i) => i * 31);
  const h = new CryptoHasher("sha512");
  for (let i = 0; i < big.length; i += 4099)
    h.update(big.subarray(i, i + 4099));
  eq(
    hex(h.digest()),
    hex(CryptoHasher.hash("sha512", big)),
    "chunked equals one shot",
  );
}
// Abandoned hashers (plain and HMAC, consumed or not) are freed by the garbage collector.
{
  const key = enc.encode("k");
  for (let i = 0; i < 20000; i++) {
    const h = new CryptoHasher("sha256", key).update(key);
    if (i % 2) h.digest();
    new CryptoHasher("sha512").update(key).copy();
  }
  globalThis.gc?.();
}
// timingSafeEqual
{
  const { timingSafeEqual: tse } = Deno.x.crypto;
  const a = enc.encode("secret-value");
  const run = () => {
    eq(tse(a, enc.encode("secret-value")), true, "equal");
    eq(tse(a, enc.encode("secret-valuf")), false, "last byte differs");
    eq(tse(a, enc.encode("Xecret-value")), false, "first byte differs");
    eq(tse(new ArrayBuffer(0), new Uint8Array(0)), true, "empty");
    eq(tse(a.buffer, new DataView(a.buffer)), true, "buffer vs view");
    eq(
      tse(
        new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4),
        new Uint8Array([1, 2, 3]),
      ),
      true,
      "offsets",
    );
    eq(
      tse(new Uint16Array([1, 2]), new Uint8Array([1, 0, 2, 0])),
      true,
      "typed array bytes",
    );
    eq(tse(new SharedArrayBuffer(4), new Uint8Array(4)), true, "sab");
  };
  run();
  for (let i = 0; i < 50000; i++) run();
  throws("length differs", () => tse(a, a.subarray(1)), RangeError);
  throws("length differs (empty)", () => tse(a, new Uint8Array(0)), RangeError);
  throws("string a", () => tse("a", a));
  throws("number b", () => tse(a, 1));
  throws("array", () => tse(a, [1]));
  throws("no args", () => tse());
}
// Deno.x.hash
{
  const { crc32, adler32 } = Deno.x.hash;
  const w = enc.encode("Wikipedia");
  eq(crc32(enc.encode("123456789")), 0xcbf43926, "crc32 check value");
  eq(adler32(w), 0x11e60398, "adler32 Wikipedia");
  eq(crc32(new ArrayBuffer(0)), 0, "crc32 empty");
  eq(adler32(new Uint8Array(0)), 1, "adler32 empty");
  const whole = enc.encode("hello, world");
  eq(
    crc32(whole.subarray(5), crc32(whole.subarray(0, 5))),
    crc32(whole),
    "crc32 seed",
  );
  eq(
    adler32(whole.subarray(5), adler32(whole.subarray(0, 5))),
    adler32(whole),
    "adler32 seed",
  );
  eq(crc32(whole.buffer), crc32(new DataView(whole.buffer)), "buffer vs view");
  eq(
    adler32(new Uint16Array(whole.buffer.slice(0, 4))),
    adler32(whole.subarray(0, 4)),
    "typed array bytes",
  );
  eq(
    crc32(new Uint8Array(1000).fill(7)) >>> 0,
    crc32(new Uint8Array(1000).fill(7)),
    "large",
  );
  throws("string", () => crc32("abc"));
  throws("array", () => adler32([1]));
  throws("no args", () => crc32());
}
console.log("ok");
