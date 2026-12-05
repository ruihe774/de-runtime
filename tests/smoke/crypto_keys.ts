/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// WebCrypto import/export and CryptoKey interop coverage.
//
// Exercises SubtleCrypto.importKey/exportKey across key formats (raw, jwk,
// spki, pkcs8) and algorithms, plus the CryptoKey static interop helpers
// (`exportNodeMaterial`, `importSync`, `fromCloneData`). Key material is
// generated locally with deterministic parameters; nothing touches the network.
import { assert, assertEquals } from "./assert.ts";

const subtle = crypto.subtle;

async function rejects(
  promise: Promise<unknown>,
  what: string,
): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof Error, `${what}: expected an Error`);
    return error;
  }
  throw new Error(`${what}: expected rejection`);
}

function bytes(length: number, start = 0): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (start + i) & 0xff;
  return out;
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes as ArrayBuffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function rsaModulusLength(jwk: JsonWebKey): number {
  assert(jwk.n !== undefined);
  const n = atob(jwk.n.replaceAll("-", "+").replaceAll("_", "/"));
  return (n.length - 1) * 8 + 32 - Math.clz32(n.charCodeAt(0));
}

// ---------------------------------------------------------------------------
// Secret-key algorithms: raw / raw-secret imports.
// ---------------------------------------------------------------------------
for (const name of ["AES-CBC", "AES-CTR", "AES-GCM"]) {
  for (const length of [16, 24, 32]) {
    const key = await subtle.importKey("raw", bytes(length), { name }, true, [
      "encrypt",
      "decrypt",
    ]);
    assertEquals(key.type, "secret");
    assertEquals(key.algorithm.name, name);
    assertEquals((key.algorithm as AesKeyAlgorithm).length, length * 8);
    const exported = new Uint8Array(await subtle.exportKey("raw", key));
    assertEquals(exported.length, length);
    // JWK round-trip.
    const jwk = await subtle.exportKey("jwk", key);
    const fromJwk = await subtle.importKey("jwk", jwk, { name }, true, [
      "encrypt",
      "decrypt",
    ]);
    assertEquals((fromJwk.algorithm as AesKeyAlgorithm).length, length * 8);
  }
  // Invalid raw length.
  await rejects(
    subtle.importKey("raw", bytes(7), { name }, true, ["encrypt"]),
    `${name} bad length`,
  );
  // A usage the algorithm does not support.
  await rejects(
    subtle.importKey("raw", bytes(16), { name }, true, ["sign"]),
    `${name} bad usage`,
  );
}

{
  const key = await subtle.importKey(
    "raw",
    bytes(16, 1),
    { name: "AES-KW" },
    true,
    ["wrapKey", "unwrapKey"],
  );
  assertEquals(key.algorithm.name, "AES-KW");
  await rejects(
    subtle.importKey("raw", bytes(16), { name: "AES-KW" }, true, ["encrypt"]),
    "AES-KW bad usage",
  );
}

// HMAC: hash as a string and as a dictionary, Uint8Array and ArrayBuffer keys.
for (const hash of ["SHA-256", { name: "SHA-384" }]) {
  const key = await subtle.importKey(
    "raw",
    bytes(32),
    { name: "HMAC", hash },
    true,
    ["sign", "verify"],
  );
  assertEquals(key.type, "secret");
  assertEquals(
    (key.algorithm as HmacKeyAlgorithm).hash.name,
    typeof hash === "string" ? hash : hash.name,
  );
  const signature = await subtle.sign("HMAC", key, bytes(8));
  assertEquals(signature.byteLength, typeof hash === "string" ? 32 : 48);
}
{
  // ArrayBuffer (not a view) is also accepted as keyData.
  const key = await subtle.importKey(
    "raw",
    bytes(16).buffer,
    { name: "HMAC", hash: "SHA-1" },
    true,
    ["sign"],
  );
  assertEquals(key.algorithm.name, "HMAC");
  // JWK round-trip.
  const jwk = await subtle.exportKey("jwk", key);
  const fromJwk = await subtle.importKey(
    "jwk",
    jwk,
    { name: "HMAC", hash: "SHA-1" },
    true,
    ["sign"],
  );
  assertEquals(fromJwk.algorithm.name, "HMAC");
  await rejects(
    subtle.importKey(
      "raw",
      bytes(16),
      { name: "HMAC", hash: "SHA-256" },
      true,
      ["encrypt"],
    ),
    "HMAC bad usage",
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...jwk, alg: "HS384" },
      { name: "HMAC", hash: "SHA-1" },
      true,
      ["sign"],
    ),
    "HMAC jwk bad alg",
  );
}

// Generic octet JWK validation shared by the secret-key algorithms.
{
  const alg = { name: "AES-GCM", length: 128 };
  const valid = { kty: "oct", k: "AAAAAAAAAAAAAAAAAAAAAA", alg: "A128GCM" };
  assertEquals(
    (await subtle.importKey("jwk", valid, alg, true, ["encrypt"])).type,
    "secret",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, kty: "RSA" }, alg, true, ["encrypt"]),
    "oct bad kty",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, use: "sig" }, alg, true, ["encrypt"]),
    "oct bad use",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, key_ops: ["sign"] }, alg, true, [
      "encrypt",
    ]),
    "oct bad key_ops",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, ext: false }, alg, true, ["encrypt"]),
    "oct ext false",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, k: undefined }, alg, true, ["encrypt"]),
    "oct missing k",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, k: "////" }, alg, true, ["encrypt"]),
    "oct bad length",
  );
  await rejects(
    subtle.importKey("jwk", { ...valid, k: "@@@@" }, alg, true, ["encrypt"]),
    "oct bad base64",
  );
}

// KDF imports and deriving bits.
for (const name of ["HKDF", "PBKDF2"]) {
  const key = await subtle.importKey("raw", bytes(16), { name }, false, [
    "deriveKey",
    "deriveBits",
  ]);
  assertEquals(key.algorithm.name, name);
  assert(!key.extractable);
  if (name === "HKDF") {
    const bits = await subtle.deriveBits(
      { name, hash: "SHA-256", salt: bytes(8), info: bytes(4) },
      key,
      128,
    );
    assertEquals(bits.byteLength, 16);
  } else {
    const bits = await subtle.deriveBits(
      { name, hash: "SHA-256", salt: bytes(8), iterations: 1000 },
      key,
      128,
    );
    assertEquals(bits.byteLength, 16);
  }
  await rejects(
    subtle.importKey("raw", bytes(16), { name }, false, ["sign"]),
    `${name} bad usage`,
  );
}

// ---------------------------------------------------------------------------
// RSA: spki / pkcs8 / jwk round-trips and JWK validation.
// ---------------------------------------------------------------------------
const rsaConfigs = [
  {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    usages: ["sign", "verify"],
    pubUsage: "verify",
    privUsage: "sign",
  },
  {
    name: "RSA-PSS",
    hash: "SHA-256",
    usages: ["sign", "verify"],
    pubUsage: "verify",
    privUsage: "sign",
  },
  {
    name: "RSA-OAEP",
    hash: "SHA-1",
    usages: ["encrypt", "decrypt"],
    pubUsage: "encrypt",
    privUsage: "decrypt",
  },
] as const;

for (const { name, hash, usages, pubUsage, privUsage } of rsaConfigs) {
  const algorithm = {
    name,
    hash,
    modulusLength: 1024,
    publicExponent: new Uint8Array([1, 0, 1]),
  };
  const pair = (await subtle.generateKey(algorithm, true, [
    ...usages,
  ])) as CryptoKeyPair;
  assertEquals(pair.publicKey.type, "public");
  assertEquals(pair.privateKey.type, "private");

  const spki = await subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
  const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
  const privJwk = await subtle.exportKey("jwk", pair.privateKey);
  assertEquals(
    (pair.publicKey.algorithm as RsaKeyAlgorithm).modulusLength,
    1024,
  );
  assertEquals(rsaModulusLength(pubJwk), 1024);

  // Unsupported sizes must fail, not succeed with AWS-LC's rounded-down key.
  for (const modulusLength of [0, 1023, 1025, 2049]) {
    const error = await rejects(
      subtle.generateKey({ ...algorithm, modulusLength }, true, [...usages]),
      `${name} unsupported modulusLength ${modulusLength}`,
    );
    assertEquals(error.name, "OperationError");
  }
  // Multiples of 128 outside the safe API's fixed size list still work.
  const unusualSize = (await subtle.generateKey(
    { ...algorithm, modulusLength: 1152, publicExponent: new Uint8Array([3]) },
    true,
    [...usages],
  )) as CryptoKeyPair;
  assertEquals(
    (unusualSize.publicKey.algorithm as RsaKeyAlgorithm).modulusLength,
    1152,
  );
  assertEquals(
    (unusualSize.privateKey.algorithm as RsaKeyAlgorithm).modulusLength,
    1152,
  );
  assertEquals(
    rsaModulusLength(await subtle.exportKey("jwk", unusualSize.publicKey)),
    1152,
  );

  const fromSpki = await subtle.importKey("spki", spki, { name, hash }, true, [
    pubUsage,
  ]);
  assertEquals(fromSpki.type, "public");
  const fromPkcs8 = await subtle.importKey(
    "pkcs8",
    pkcs8,
    { name, hash },
    true,
    [privUsage],
  );
  assertEquals(fromPkcs8.type, "private");
  const fromPubJwk = await subtle.importKey(
    "jwk",
    pubJwk,
    { name, hash },
    true,
    [pubUsage],
  );
  assertEquals(fromPubJwk.type, "public");
  const fromPrivJwk = await subtle.importKey(
    "jwk",
    privJwk,
    { name, hash },
    true,
    [privUsage],
  );
  assertEquals(fromPrivJwk.type, "private");

  // The public exponent is accepted as a plain ArrayBuffer too; the WebIDL
  // converter parses it even for formats where the value is not needed.
  const fromBufferExponent = await subtle.importKey(
    "spki",
    spki,
    {
      name,
      hash,
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]).buffer,
    },
    true,
    [pubUsage],
  );
  assertEquals(fromBufferExponent.type, "public");
}

// RSA JWK validation errors.
{
  const pair = (await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = await subtle.exportKey("jwk", pair.publicKey);
  const priv = await subtle.exportKey("jwk", pair.privateKey);
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

  await rejects(
    subtle.importKey("jwk", { ...pub, kty: "EC" }, alg, true, ["verify"]),
    "rsa kty",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, use: "enc" }, alg, true, ["verify"]),
    "rsa use",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, key_ops: ["bogus"] }, alg, true, [
      "verify",
    ]),
    "rsa key_ops invalid",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, key_ops: ["sign"] }, alg, true, [
      "verify",
    ]),
    "rsa key_ops mismatch",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, ext: false }, alg, true, ["verify"]),
    "rsa ext",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, alg: "RSA-OAEP" }, alg, true, ["verify"]),
    "rsa alg",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, n: undefined }, alg, true, ["verify"]),
    "rsa missing n",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, e: undefined }, alg, true, ["verify"]),
    "rsa missing e",
  );
  await rejects(
    subtle.importKey(
      "jwk",
      {
        ...priv,
        p: undefined,
        q: undefined,
        dp: undefined,
        dq: undefined,
        qi: undefined,
      },
      alg,
      true,
      ["sign"],
    ),
    "rsa non-optimized private",
  );
  await rejects(
    subtle.importKey("jwk", { ...priv, q: undefined }, alg, true, ["sign"]),
    "rsa missing q",
  );
  await rejects(
    subtle.importKey("jwk", { ...priv, dp: undefined }, alg, true, ["sign"]),
    "rsa missing dp",
  );
  await rejects(
    subtle.importKey("jwk", { ...priv, dq: undefined }, alg, true, ["sign"]),
    "rsa missing dq",
  );
  await rejects(
    subtle.importKey("jwk", { ...priv, qi: undefined }, alg, true, ["sign"]),
    "rsa missing qi",
  );
  await rejects(
    subtle.importKey("jwk", { ...priv, oth: [] }, alg, true, ["sign"]),
    "rsa oth",
  );
  // Missing hash in the algorithm dictionary.
  await rejects(
    subtle.importKey(
      "spki",
      await subtle.exportKey("spki", pair.publicKey),
      {
        name: "RSASSA-PKCS1-v1_5",
      },
      true,
      ["verify"],
    ),
    "rsa missing hash",
  );
}

// ---------------------------------------------------------------------------
// EC: all supported curves, formats and usages.
// ---------------------------------------------------------------------------
for (const namedCurve of ["P-256", "P-384", "P-521"]) {
  for (const name of ["ECDSA", "ECDH"]) {
    const usages =
      name === "ECDSA" ? ["sign", "verify"] : ["deriveKey", "deriveBits"];
    const pubUsages = name === "ECDSA" ? ["verify"] : [];
    const privUsages =
      name === "ECDSA" ? ["sign"] : ["deriveKey", "deriveBits"];
    const algorithm = { name, namedCurve };
    const pair = (await subtle.generateKey(
      algorithm,
      true,
      usages,
    )) as CryptoKeyPair;

    const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
    const privJwk = await subtle.exportKey("jwk", pair.privateKey);
    const spki = await subtle.exportKey("spki", pair.publicKey);
    const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
    const raw = await subtle.exportKey("raw", pair.publicKey);

    assertEquals(
      (await subtle.importKey("jwk", pubJwk, algorithm, true, pubUsages)).type,
      "public",
    );
    assertEquals(
      (await subtle.importKey("jwk", privJwk, algorithm, true, privUsages))
        .type,
      "private",
    );
    assertEquals(
      (await subtle.importKey("spki", spki, algorithm, true, pubUsages)).type,
      "public",
    );
    assertEquals(
      (await subtle.importKey("pkcs8", pkcs8, algorithm, true, privUsages))
        .type,
      "private",
    );
    assertEquals(
      (await subtle.importKey("raw", raw, algorithm, true, pubUsages)).type,
      "public",
    );
    assertEquals(
      (await subtle.importKey("raw-public", raw, algorithm, true, pubUsages))
        .type,
      "public",
    );

    // Accept SEC1 compressed points, but reject hybrid encodings even when
    // the parity bit agrees with the valid point's y coordinate.
    const point = new Uint8Array(raw);
    const coordinateLength = (point.length - 1) / 2;
    const compressed = new Uint8Array(1 + coordinateLength);
    compressed[0] = 2 | (point[point.length - 1] & 1);
    compressed.set(point.subarray(1, 1 + coordinateLength), 1);
    const compressedKey = await subtle.importKey(
      "raw",
      compressed,
      algorithm,
      true,
      pubUsages,
    );
    assertEquals(
      toHex(await subtle.exportKey("raw", compressedKey)),
      toHex(raw),
    );
    for (const prefix of [0, 2, 3, 5, 6, 7]) {
      const invalidPoint = point.slice();
      invalidPoint[0] = prefix;
      const invalidSpki = new Uint8Array(spki.slice(0));
      invalidSpki[invalidSpki.length - point.length] = prefix;
      for (const [format, data] of [
        ["raw", invalidPoint],
        ["spki", invalidSpki],
      ] as const) {
        const error = await rejects(
          subtle.importKey(format, data, algorithm, true, pubUsages),
          `${name} ${namedCurve} ${format} invalid point prefix ${prefix}`,
        );
        assertEquals(error.name, "DataError");
      }
    }
    for (const invalidPoint of [
      point.subarray(0, point.length - 1),
      new Uint8Array([...point, 0]),
    ]) {
      const error = await rejects(
        subtle.importKey("raw", invalidPoint, algorithm, true, pubUsages),
        `${name} ${namedCurve} invalid point length`,
      );
      assertEquals(error.name, "DataError");
    }

    // ECDH public keys take no usages.
    if (name === "ECDH") {
      await rejects(
        subtle.importKey("spki", spki, algorithm, true, ["deriveKey"]),
        "ecdh spki usages",
      );
    }
  }
}

// EC JWK/algorithm validation errors.
{
  const pair = (await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = await subtle.exportKey("jwk", pair.publicKey);
  const alg = { name: "ECDSA", namedCurve: "P-256" };
  await rejects(
    subtle.importKey("jwk", { ...pub, kty: "RSA" }, alg, true, ["verify"]),
    "ec kty",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, use: "enc" }, alg, true, ["verify"]),
    "ec use",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, key_ops: ["sign"] }, alg, true, [
      "verify",
    ]),
    "ec key_ops",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, x: undefined }, alg, true, ["verify"]),
    "ec missing x",
  );
  await rejects(
    subtle.importKey("jwk", { ...pub, y: undefined }, alg, true, ["verify"]),
    "ec missing y",
  );
  await rejects(
    subtle.importKey("raw", bytes(65), { name: "ECDSA" }, true, ["verify"]),
    "ec missing namedCurve",
  );
  await rejects(
    subtle.importKey(
      "raw",
      bytes(65),
      { name: "ECDSA", namedCurve: "P-192" },
      true,
      ["verify"],
    ),
    "ec bad namedCurve",
  );
  await rejects(
    subtle.importKey(
      "raw",
      bytes(10),
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"],
    ),
    "ec bad raw point",
  );
}

// ---------------------------------------------------------------------------
// OKP: Ed25519 / X25519.
// ---------------------------------------------------------------------------
for (const [name, privUsages, pubUsages] of [
  ["Ed25519", ["sign"], ["verify"]],
  ["X25519", ["deriveKey", "deriveBits"], []],
] as const) {
  const pair = (await subtle.generateKey({ name }, true, [
    ...new Set([...privUsages, ...pubUsages]),
  ])) as CryptoKeyPair;
  const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
  const privJwk = await subtle.exportKey("jwk", pair.privateKey);
  const spki = await subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
  const raw = await subtle.exportKey("raw", pair.publicKey);

  assertEquals(
    (await subtle.importKey("jwk", pubJwk, { name }, true, pubUsages)).type,
    "public",
  );
  assertEquals(
    (await subtle.importKey("jwk", privJwk, { name }, true, privUsages)).type,
    "private",
  );
  assertEquals(
    (await subtle.importKey("spki", spki, { name }, true, pubUsages)).type,
    "public",
  );
  assertEquals(
    (await subtle.importKey("pkcs8", pkcs8, { name }, true, privUsages)).type,
    "private",
  );
  assertEquals(
    (await subtle.importKey("raw", raw, { name }, true, pubUsages)).type,
    "public",
  );

  // Wrong key sizes are rejected for raw imports.
  const wrongLen = 31;
  await rejects(
    subtle.importKey("raw", bytes(wrongLen), { name }, true, pubUsages),
    `${name} bad raw length`,
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pubJwk, kty: "RSA" },
      { name },
      true,
      pubUsages,
    ),
    `${name} bad kty`,
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pubJwk, crv: "P-256" },
      { name },
      true,
      pubUsages,
    ),
    `${name} bad crv`,
  );
}

// ---------------------------------------------------------------------------
// ImportKeyData shape errors and unsupported combinations.
// ---------------------------------------------------------------------------
await rejects(
  subtle.importKey("jwk", bytes(16), { name: "AES-GCM" }, true, ["encrypt"]),
  "jwk with buffer",
);
await rejects(
  subtle.importKey("raw", { kty: "oct" }, { name: "AES-GCM" }, true, [
    "encrypt",
  ]),
  "raw with object",
);
await rejects(
  subtle.importKey("raw", "string", { name: "AES-GCM" }, true, ["encrypt"]),
  "raw with string",
);
await rejects(
  subtle.importKey(
    "spki",
    bytes(8),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately passes an invalid or unsupported algorithm to exercise the error path
    { name: "NotAnAlgorithm" } as any,
    true,
    [],
  ),
  "unknown algorithm",
);

// ---------------------------------------------------------------------------
// CryptoKey static interop helpers (node interop surface).
// ---------------------------------------------------------------------------
{
  // Secret key material.
  const secret = await subtle.importKey(
    "raw",
    bytes(32, 3),
    { name: "HMAC", hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const material = CryptoKey.exportNodeMaterial(secret);
  assertEquals(material.type, "secret");
  assertEquals(Array.from(material.data), Array.from(bytes(32, 3)));

  // importSync from raw bytes.
  const sync = CryptoKey.importSync(
    "raw",
    bytes(32),
    { name: "HMAC", hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKey;
  assertEquals(sync.type, "secret");
  // RSA public/private material exports SPKI/PKCS#8 DER.
  const rsa = (await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const rsaPub = CryptoKey.exportNodeMaterial(rsa.publicKey);
  assertEquals(rsaPub.type, "public");
  assert(rsaPub.data.length > 0);
  const rsaPriv = CryptoKey.exportNodeMaterial(rsa.privateKey);
  assertEquals(rsaPriv.type, "private");
  assert(rsaPriv.data.length > 0);

  // EC and OKP material, including the okp PKCS#8 wrapper.
  const ec = (await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  assertEquals(CryptoKey.exportNodeMaterial(ec.publicKey).type, "public");
  assertEquals(CryptoKey.exportNodeMaterial(ec.privateKey).type, "private");
  const ed = (await subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  assertEquals(CryptoKey.exportNodeMaterial(ed.publicKey).type, "public");
  assertEquals(CryptoKey.exportNodeMaterial(ed.privateKey).type, "private");
  // Non-keys and algorithms without node material are rejected.
  let notKey: unknown;
  try {
    CryptoKey.exportNodeMaterial({});
  } catch (error) {
    notKey = error;
  }
  assert(notKey instanceof TypeError);
}

// fromCloneData reconstructs keys from the structured-clone snapshot shape.
{
  const hmac = CryptoKey.fromCloneData({
    keyType: "secret",
    extractable: true,
    usages: ["sign", "verify"],
    algorithm: { name: "HMAC", hash: { name: "SHA-256" } },
    keyData: { type: "secret", data: bytes(32) },
  }) as CryptoKey;
  assertEquals(hmac.algorithm.name, "HMAC");
  assertEquals(hmac.extractable, true);
  assertEquals((await subtle.sign("HMAC", hmac, bytes(4))).byteLength, 32);

  // Hash as a plain string, plus algorithm `length`.
  const aes = CryptoKey.fromCloneData({
    keyType: "secret",
    extractable: false,
    usages: ["encrypt", "decrypt"],
    algorithm: { name: "AES-GCM", length: 128 },
    keyData: { type: "secret", data: bytes(16) },
  }) as CryptoKey;
  assertEquals(aes.algorithm.name, "AES-GCM");
  assertEquals((aes.algorithm as AesKeyAlgorithm).length, 128);
  assertEquals(aes.extractable, false);

  // Missing/invalid fields are rejected.
  const bad = [
    "not-an-object",
    { extractable: true, algorithm: { name: "HMAC" }, keyData: bytes(32) },
    {
      keyType: "bogus",
      algorithm: { name: "HMAC" },
      keyData: { type: "secret", data: bytes(32) },
    },
    { keyType: "secret", keyData: { type: "secret", data: bytes(32) } },
    { keyType: "secret", algorithm: { name: "HMAC" } },
    {
      keyType: "secret",
      algorithm: { name: "HMAC" },
      keyData: { type: "secret" },
    },
    { keyType: "secret", algorithm: { name: "HMAC" }, keyData: "nope" },
  ];
  for (const data of bad) {
    let error: unknown;
    try {
      CryptoKey.fromCloneData(data);
    } catch (caught) {
      error = caught;
    }
    assert(
      error instanceof Error,
      `fromCloneData rejected ${JSON.stringify(data)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Dropped tentative-only algorithms (webcrypto-modern-algos, X448) reject
// with NotSupportedError, and the modern-algos-only methods are gone.
// ---------------------------------------------------------------------------
{
  const droppedGenerate = [
    "ML-KEM-512",
    "ML-KEM-768",
    "ML-KEM-1024",
    "ML-DSA-44",
    "ML-DSA-65",
    "ML-DSA-87",
    "SLH-DSA-SHA2-128s",
    "SLH-DSA-SHAKE-256f",
    "AES-OCB",
    "ChaCha20-Poly1305",
    "KMAC128",
    "KMAC256",
    "X448",
  ];
  for (const name of droppedGenerate) {
    const error = await rejects(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately passes an invalid or unsupported algorithm to exercise the error path
      subtle.generateKey({ name } as any, true, ["sign"]),
      `${name} generateKey`,
    );
    assertEquals(error.name, "NotSupportedError");
  }
  for (const name of [
    "SHA3-256",
    "SHA3-384",
    "SHA3-512",
    "cSHAKE128",
    "cSHAKE256",
    "TurboSHAKE128",
    "KT128",
    "KangarooTwelve",
  ]) {
    const error = await rejects(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately passes an invalid or unsupported algorithm to exercise the error path
      subtle.digest(name as any, bytes(4)),
      `${name} digest`,
    );
    assertEquals(error.name, "NotSupportedError");
  }
  const kdfKey = await subtle.importKey(
    "raw",
    bytes(16),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const argonError = await rejects(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately passes an invalid or unsupported algorithm to exercise the error path
    subtle.deriveBits({ name: "Argon2id" } as any, kdfKey, 128),
    "Argon2id deriveBits",
  );
  assertEquals(argonError.name, "NotSupportedError");
  const sha3HashError = await rejects(
    subtle.importKey(
      "raw",
      bytes(16),
      { name: "HMAC", hash: "SHA3-256" },
      true,
      ["sign"],
    ),
    "HMAC with SHA3-256 hash import",
  );
  assertEquals(sha3HashError.name, "NotSupportedError");

  // supports() reflects exactly the surviving registry.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SubtleCrypto members under test are missing from the lib types
  const supports = (globalThis as any).SubtleCrypto.supports as (
    operation: string,
    algorithm: string | Record<string, unknown>,
  ) => boolean;
  assertEquals(supports("digest", "SHA-256"), true);
  assertEquals(supports("digest", "SHA3-256"), false);
  assertEquals(supports("digest", "cSHAKE128"), false);
  assertEquals(supports("generateKey", "AES-GCM"), true);
  assertEquals(supports("generateKey", "ML-KEM-768"), false);
  assertEquals(supports("encrypt", "AES-GCM"), true);
  assertEquals(supports("encrypt", "AES-OCB"), false);
  assertEquals(supports("encrypt", "ChaCha20-Poly1305"), false);
  assertEquals(supports("sign", "KMAC128"), false);
  assertEquals(supports("deriveBits", "Argon2id"), false);
  assertEquals(supports("deriveBits", "X448"), false);
  assertEquals(supports("getPublicKey", "Ed25519"), false);
  assertEquals(supports("encapsulateKey", "ML-KEM-768"), false);

  for (const operation of ["encrypt", "decrypt", "wrapKey", "unwrapKey"]) {
    for (const ivLength of [1, 8, 12, 16, 32]) {
      assertEquals(
        supports(operation, { name: "AES-GCM", iv: bytes(ivLength) }),
        true,
      );
    }
    assertEquals(supports(operation, { name: "AES-GCM", iv: bytes(0) }), false);
    assertEquals(
      supports(operation, { name: "AES-GCM", iv: bytes(32), tagLength: 17 }),
      false,
    );
  }

  // The modern-algos-only SubtleCrypto methods are not present.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SubtleCrypto members under test are missing from the lib types
  const subtleAny = subtle as any;
  assertEquals(subtleAny.getPublicKey, undefined);
  assertEquals(subtleAny.encapsulateKey, undefined);
  assertEquals(subtleAny.encapsulateBits, undefined);
  assertEquals(subtleAny.decapsulateKey, undefined);
  assertEquals(subtleAny.decapsulateBits, undefined);
}

// ---------------------------------------------------------------------------
// Stage-3 (aws-lc) operation coverage: truncated GCM tags and non-12-byte
// IVs, arbitrary AES-CTR counter lengths, AES-KW with a 192-bit KEK,
// ECDSA with cross curve/hash pairings, and sub-2048-bit RSA.
// ---------------------------------------------------------------------------
{
  const key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  for (const ivLength of [8, 32]) {
    const iv = bytes(ivLength, 7);
    for (const tagLength of [32, 64, 96, 104, 112, 120, 128]) {
      const ct = await subtle.encrypt(
        { name: "AES-GCM", iv, tagLength },
        key,
        bytes(9),
      );
      assertEquals(ct.byteLength, 9 + tagLength / 8);
      const pt = new Uint8Array(
        await subtle.decrypt({ name: "AES-GCM", iv, tagLength }, key, ct),
      );
      assertEquals(Array.from(pt), Array.from(bytes(9)));
      const tampered = new Uint8Array(ct);
      tampered[0] ^= 1;
      await rejects(
        subtle.decrypt({ name: "AES-GCM", iv, tagLength }, key, tampered),
        `AES-GCM tampered IV length ${ivLength} tagLength ${tagLength}`,
      );
    }
  }

  const ctrKey = await subtle.generateKey(
    { name: "AES-CTR", length: 128 },
    true,
    ["encrypt", "decrypt"],
  );
  for (const length of [2, 13, 100, 128]) {
    const counter = bytes(16, 250);
    const ct = await subtle.encrypt(
      { name: "AES-CTR", counter, length },
      ctrKey,
      bytes(40),
    );
    const pt = new Uint8Array(
      await subtle.decrypt({ name: "AES-CTR", counter, length }, ctrKey, ct),
    );
    assertEquals(Array.from(pt), Array.from(bytes(40)));
  }

  // Wrapping through zero is allowed, but using more than a full counter
  // period would repeat the keystream, even for a partial final block.
  for (const length of [1, 2]) {
    const counter = bytes(16, 250);
    const mask = (1 << length) - 1;
    counter[15] |= mask;
    const algorithm = { name: "AES-CTR", counter, length };
    const periodBytes = 16 * (1 << length);
    for (const size of [0, 1, periodBytes - 1, periodBytes]) {
      const plaintext = bytes(size);
      const ciphertext = await subtle.encrypt(algorithm, ctrKey, plaintext);
      const decrypted = await subtle.decrypt(algorithm, ctrKey, ciphertext);
      assertEquals(toHex(decrypted), toHex(plaintext));
    }
    for (const size of [periodBytes + 1, periodBytes + 16]) {
      const encryptError = await rejects(
        subtle.encrypt(algorithm, ctrKey, bytes(size)),
        `AES-CTR ${length}-bit counter encrypt ${size} bytes`,
      );
      assertEquals(encryptError.name, "OperationError");
      const decryptError = await rejects(
        subtle.decrypt(algorithm, ctrKey, bytes(size)),
        `AES-CTR ${length}-bit counter decrypt ${size} bytes`,
      );
      assertEquals(decryptError.name, "OperationError");
    }

    const wrapped = new Uint8Array(
      await subtle.encrypt(algorithm, ctrKey, new Uint8Array(32)),
    );
    const wrappedCounter = counter.slice();
    wrappedCounter[15] &= ~mask;
    const firstAtZero = await subtle.encrypt(
      { name: "AES-CTR", counter: wrappedCounter, length: 128 },
      ctrKey,
      new Uint8Array(16),
    );
    assertEquals(toHex(wrapped.subarray(16)), toHex(firstAtZero));
  }

  const kek = await subtle.generateKey({ name: "AES-KW", length: 192 }, true, [
    "wrapKey",
    "unwrapKey",
  ]);
  const wrapped = await subtle.wrapKey("raw", key, kek, "AES-KW");
  assertEquals(wrapped.byteLength, 40);
  const unwrapped = await subtle.unwrapKey(
    "raw",
    wrapped,
    kek,
    "AES-KW",
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt"],
  );
  assertEquals((unwrapped.algorithm as AesKeyAlgorithm).length, 256);

  // AES-KW known answers: RFC 3394 §4.1 (128-bit KEK), §4.2 (192-bit
  // KEK, the case the safe aws_lc_rs key_wrap API cannot express) and
  // §4.6 (256-bit KEK, 256-bit key).
  for (const [kekHex, keyHex, wrappedHex] of [
    [
      "000102030405060708090a0b0c0d0e0f",
      "00112233445566778899aabbccddeeff",
      "1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5",
    ],
    [
      "000102030405060708090a0b0c0d0e0f1011121314151617",
      "00112233445566778899aabbccddeeff",
      "96778b25ae6ca435f92b5b97c050aed2468ab8a17ad84e5d",
    ],
    [
      "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
      "00112233445566778899aabbccddeeff000102030405060708090a0b0c0d0e0f",
      "28c9f404c4b810f4cbccb35cfb87f8263f5786e2d80ed326cbc7f0e71a99f43bfb988b9b7a02dd21",
    ],
  ] as const) {
    const katKek = await subtle.importKey(
      "raw",
      fromHex(kekHex),
      "AES-KW",
      false,
      ["wrapKey", "unwrapKey"],
    );
    const katKey = await subtle.importKey(
      "raw",
      fromHex(keyHex),
      { name: "AES-GCM" },
      true,
      ["encrypt"],
    );
    const wrapped = new Uint8Array(
      await subtle.wrapKey("raw", katKey, katKek, "AES-KW"),
    );
    assertEquals(toHex(wrapped), wrappedHex);
    const back = await subtle.unwrapKey(
      "raw",
      wrapped,
      katKek,
      "AES-KW",
      { name: "AES-GCM" },
      true,
      ["encrypt"],
    );
    assertEquals(toHex(await subtle.exportKey("raw", back)), keyHex);
    const tampered = new Uint8Array(wrapped);
    tampered[0] ^= 1;
    await rejects(
      subtle.unwrapKey(
        "raw",
        tampered,
        katKek,
        "AES-KW",
        { name: "AES-GCM" },
        true,
        ["encrypt"],
      ),
      "AES-KW tampered wrap",
    );
  }

  // RFC 3394 requires at least two 64-bit blocks of plaintext; aws-lc
  // enforces it (an 8-byte plaintext used to be wrapped).
  const shortKek = await subtle.importKey(
    "raw",
    fromHex("000102030405060708090a0b0c0d0e0f"),
    "AES-KW",
    false,
    ["wrapKey"],
  );
  const shortKey = await subtle.importKey(
    "raw",
    bytes(8),
    { name: "HMAC", hash: "SHA-256" },
    true,
    ["sign"],
  );
  await rejects(
    subtle.wrapKey("raw", shortKey, shortKek, "AES-KW"),
    "AES-KW 8-byte plaintext",
  );

  // AES-CTR known answer: NIST SP 800-38A F.5.1 (CTR-AES128), which pins
  // the hand-rolled counter in encrypt.rs.
  const ctrKatKey = await subtle.importKey(
    "raw",
    fromHex("2b7e151628aed2a6abf7158809cf4f3c"),
    "AES-CTR",
    false,
    ["encrypt", "decrypt"],
  );
  const ctrKatCounter = fromHex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff");
  const ctrKatPlain = fromHex(
    "6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51",
  );
  const ctrKatCipher = new Uint8Array(
    await subtle.encrypt(
      { name: "AES-CTR", counter: ctrKatCounter, length: 128 },
      ctrKatKey,
      ctrKatPlain,
    ),
  );
  assertEquals(
    toHex(ctrKatCipher),
    "874d6191b620e3261bef6864990db6ce9806f66b7970fdff8617187bb9fffdff",
  );
  const ctrKatBack = new Uint8Array(
    await subtle.decrypt(
      { name: "AES-CTR", counter: ctrKatCounter, length: 128 },
      ctrKatKey,
      ctrKatCipher,
    ),
  );
  assertEquals(toHex(ctrKatBack), toHex(ctrKatPlain));

  for (const namedCurve of ["P-256", "P-384", "P-521"] as const) {
    const pair = (await subtle.generateKey(
      { name: "ECDSA", namedCurve },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    // Cross pairings the safe aws-lc signing constants cannot express:
    // P-256/SHA-512, P-384/SHA-1 and P-521/SHA-1 go through EVP.
    for (const hash of ["SHA-1", "SHA-512"] as const) {
      const sig = await subtle.sign(
        { name: "ECDSA", hash },
        pair.privateKey,
        bytes(8),
      );
      assert(
        await subtle.verify(
          { name: "ECDSA", hash },
          pair.publicKey,
          sig,
          bytes(8),
        ),
        `ECDSA ${namedCurve}/${hash} verifies`,
      );
    }
  }

  // 1024-bit RSA with exponent 3: keygen, sign/verify and OAEP all run
  // on keys below the safe API's 2048-bit floor.
  const rsa = (await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([3]),
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const sig = await subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, bytes(8));
  assertEquals(sig.byteLength, 128);
  assert(
    await subtle.verify("RSASSA-PKCS1-v1_5", rsa.publicKey, sig, bytes(8)),
    "RSA-1024 verifies",
  );
  const oaep = (await subtle.generateKey(
    {
      name: "RSA-OAEP",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["encrypt", "decrypt"],
  )) as CryptoKeyPair;
  const ct = await subtle.encrypt(
    { name: "RSA-OAEP", label: bytes(4) },
    oaep.publicKey,
    bytes(6),
  );
  const pt = new Uint8Array(
    await subtle.decrypt(
      { name: "RSA-OAEP", label: bytes(4) },
      oaep.privateKey,
      ct,
    ),
  );
  assertEquals(Array.from(pt), Array.from(bytes(6)));
}

// Sanity: generated keys are distinct.
{
  const a = await subtle.importKey(
    "raw",
    bytes(16, 1),
    { name: "AES-GCM" },
    true,
    ["encrypt"],
  );
  const b = await subtle.importKey(
    "raw",
    bytes(16, 2),
    { name: "AES-GCM" },
    true,
    ["encrypt"],
  );
  const exportedA = Array.from(
    new Uint8Array(await subtle.exportKey("raw", a)),
  );
  const exportedB = Array.from(
    new Uint8Array(await subtle.exportKey("raw", b)),
  );
  assert(
    JSON.stringify(exportedA) !== JSON.stringify(exportedB),
    "distinct keys export distinct bytes",
  );
}

console.log("ok");
