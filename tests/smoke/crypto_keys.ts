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

// ---------------------------------------------------------------------------
// Secret-key algorithms: raw / raw-secret imports.
// ---------------------------------------------------------------------------
for (const name of ["AES-CBC", "AES-CTR", "AES-GCM", "AES-OCB"]) {
  for (const length of [16, 24, 32]) {
    const key = await subtle.importKey(
      "raw",
      bytes(length),
      { name },
      true,
      ["encrypt", "decrypt"],
    );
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
  assertEquals(
    signature.byteLength,
    typeof hash === "string" ? 32 : 48,
  );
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
    subtle.importKey("raw", bytes(16), { name: "HMAC", hash: "SHA-256" }, true, [
      "encrypt",
    ]),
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
    subtle.importKey(
      "jwk",
      { ...valid, key_ops: ["sign"] },
      alg,
      true,
      ["encrypt"],
    ),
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
    subtle.importKey(
      "jwk",
      { ...valid, k: "////" },
      alg,
      true,
      ["encrypt"],
    ),
    "oct bad length",
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...valid, k: "@@@@" },
      alg,
      true,
      ["encrypt"],
    ),
    "oct bad base64",
  );
}

// ChaCha20-Poly1305 uses raw secrets (`raw` is accepted by the node interop
// importSync bridge, exercised further down).
{
  const key = await subtle.importKey(
    "raw-secret",
    bytes(32),
    { name: "ChaCha20-Poly1305" },
    true,
    ["encrypt", "decrypt"],
  );
  assertEquals(key.algorithm.name, "ChaCha20-Poly1305");
  const jwk = await subtle.exportKey("jwk", key);
  assertEquals(
    (await subtle.importKey("jwk", jwk, { name: "ChaCha20-Poly1305" }, true, [
      "encrypt",
    ])).type,
    "secret",
  );
  await rejects(
    subtle.importKey(
      "raw-secret",
      bytes(31),
      { name: "ChaCha20-Poly1305" },
      true,
      ["encrypt"],
    ),
    "ChaCha20 bad length",
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...jwk, alg: "A128GCM" },
      { name: "ChaCha20-Poly1305" },
      true,
      ["encrypt"],
    ),
    "ChaCha20 jwk bad alg",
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
  const pair = await subtle.generateKey(algorithm, true, [
    ...usages,
  ]) as CryptoKeyPair;
  assertEquals(pair.publicKey.type, "public");
  assertEquals(pair.privateKey.type, "private");

  const spki = await subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
  const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
  const privJwk = await subtle.exportKey("jwk", pair.privateKey);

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
  const pair = await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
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
    subtle.importKey(
      "jwk",
      { ...pub, key_ops: ["bogus"] },
      alg,
      true,
      ["verify"],
    ),
    "rsa key_ops invalid",
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pub, key_ops: ["sign"] },
      alg,
      true,
      ["verify"],
    ),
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
      { ...priv, p: undefined, q: undefined, dp: undefined, dq: undefined, qi: undefined },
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
    subtle.importKey("spki", await subtle.exportKey("spki", pair.publicKey), {
      name: "RSASSA-PKCS1-v1_5",
    }, true, ["verify"]),
    "rsa missing hash",
  );
}

// ---------------------------------------------------------------------------
// EC: all supported curves, formats and usages.
// ---------------------------------------------------------------------------
for (const namedCurve of ["P-256", "P-384", "P-521"]) {
  for (const name of ["ECDSA", "ECDH"]) {
    const usages = name === "ECDSA" ? ["sign", "verify"] : ["deriveKey", "deriveBits"];
    const pubUsages = name === "ECDSA" ? ["verify"] : [];
    const privUsages = name === "ECDSA" ? ["sign"] : ["deriveKey", "deriveBits"];
    const algorithm = { name, namedCurve };
    const pair = await subtle.generateKey(algorithm, true, usages) as CryptoKeyPair;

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
      (await subtle.importKey("jwk", privJwk, algorithm, true, privUsages)).type,
      "private",
    );
    assertEquals(
      (await subtle.importKey("spki", spki, algorithm, true, pubUsages)).type,
      "public",
    );
    assertEquals(
      (await subtle.importKey("pkcs8", pkcs8, algorithm, true, privUsages)).type,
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
  const pair = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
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
    subtle.importKey("jwk", { ...pub, key_ops: ["sign"] }, alg, true, ["verify"]),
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
// OKP: Ed25519 / X25519 / X448.
// ---------------------------------------------------------------------------
for (
  const [name, privUsages, pubUsages] of [
    ["Ed25519", ["sign"], ["verify"]],
    ["X25519", ["deriveKey", "deriveBits"], []],
    ["X448", ["deriveKey", "deriveBits"], []],
  ] as const
) {
  const pair = await subtle.generateKey({ name }, true, [
    ...new Set([...privUsages, ...pubUsages]),
  ]) as CryptoKeyPair;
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
  const wrongLen = name === "X448" ? 55 : 31;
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
// Post-quantum and hash-based signatures (AKP JWK / spki / pkcs8).
// ---------------------------------------------------------------------------
for (
  const [name, usages, pubUsages, privUsages] of [
    ["ML-KEM-768", ["encapsulateKey", "decapsulateKey", "encapsulateBits", "decapsulateBits"], ["encapsulateKey", "encapsulateBits"], ["decapsulateKey", "decapsulateBits"]],
    ["ML-KEM-1024", ["encapsulateKey", "decapsulateKey", "encapsulateBits", "decapsulateBits"], ["encapsulateKey", "encapsulateBits"], ["decapsulateKey", "decapsulateBits"]],
    ["ML-DSA-44", ["sign", "verify"], ["verify"], ["sign"]],
    ["ML-DSA-65", ["sign", "verify"], ["verify"], ["sign"]],
    ["ML-DSA-87", ["sign", "verify"], ["verify"], ["sign"]],
    ["SLH-DSA-SHA2-128s", ["sign", "verify"], ["verify"], ["sign"]],
  ] as const
) {
  const pair = await subtle.generateKey({ name }, true, [
    ...usages,
  ]) as CryptoKeyPair;
  const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
  const privJwk = await subtle.exportKey("jwk", pair.privateKey);
  const spki = await subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);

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

  // Raw public keys and seeded/raw private keys round-trip.
  const rawPublic = await subtle.exportKey("raw-public", pair.publicKey);
  assertEquals(
    (await subtle.importKey("raw-public", rawPublic, { name }, true, pubUsages))
      .type,
    "public",
  );
  const privateFormat = name.startsWith("SLH-") ? "raw-private" : "raw-seed";
  const rawPrivate = await subtle.exportKey(
    privateFormat as "raw-seed" | "raw-private",
    pair.privateKey,
  );
  assertEquals(
    (await subtle.importKey(privateFormat, rawPrivate, { name }, true, [
      ...privUsages,
    ])).type,
    "private",
  );
  // `raw` itself is not a supported format.
  await rejects(
    subtle.importKey("raw", bytes(32), { name }, true, [...pubUsages]),
    `${name} raw unsupported`,
  );
  // AKP JWK validation.
  await rejects(
    subtle.importKey("jwk", { ...pubJwk, kty: "RSA" }, { name }, true, [
      ...pubUsages,
    ]),
    `${name} bad kty`,
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pubJwk, alg: "bogus" },
      { name },
      true,
      [...pubUsages],
    ),
    `${name} bad alg`,
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pubJwk, use: name.startsWith("ML-KEM") ? "sig" : "enc" },
      { name },
      true,
      [...pubUsages],
    ),
    `${name} bad use`,
  );
  await rejects(
    subtle.importKey(
      "jwk",
      { ...pubJwk, ext: false },
      { name },
      true,
      [...pubUsages],
    ),
    `${name} ext false`,
  );
  // Wrong raw key sizes.
  await rejects(
    subtle.importKey("raw-public", bytes(3), { name }, true, [...pubUsages]),
    `${name} bad raw-public length`,
  );
  if (!name.startsWith("SLH-")) {
    await rejects(
      subtle.importKey("raw-seed", bytes(3), { name }, true, [...privUsages]),
      `${name} bad raw-seed length`,
    );
  }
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
  // deno-lint-ignore no-explicit-any
  subtle.importKey("spki", bytes(8), { name: "NotAnAlgorithm" } as any, true, []),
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

  // importSync from raw bytes (also exercises the ChaCha raw -> raw-secret
  // remap).
  const sync = CryptoKey.importSync(
    "raw",
    bytes(32),
    { name: "HMAC", hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKey;
  assertEquals(sync.type, "secret");
  const syncChaCha = CryptoKey.importSync(
    "raw",
    bytes(32),
    { name: "ChaCha20-Poly1305" },
    true,
    ["encrypt", "decrypt"],
  ) as CryptoKey;
  assertEquals(syncChaCha.type, "secret");

  // RSA public/private material exports SPKI/PKCS#8 DER.
  const rsa = await subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const rsaPub = CryptoKey.exportNodeMaterial(rsa.publicKey);
  assertEquals(rsaPub.type, "public");
  assert(rsaPub.data.length > 0);
  const rsaPriv = CryptoKey.exportNodeMaterial(rsa.privateKey);
  assertEquals(rsaPriv.type, "private");
  assert(rsaPriv.data.length > 0);

  // EC and OKP material, including the okp PKCS#8 wrapper.
  const ec = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  assertEquals(CryptoKey.exportNodeMaterial(ec.publicKey).type, "public");
  assertEquals(CryptoKey.exportNodeMaterial(ec.privateKey).type, "private");
  const ed = await subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ]) as CryptoKeyPair;
  assertEquals(CryptoKey.exportNodeMaterial(ed.publicKey).type, "public");
  assertEquals(CryptoKey.exportNodeMaterial(ed.privateKey).type, "private");
  const x448 = await subtle.generateKey({ name: "X448" }, true, [
    "deriveKey",
    "deriveBits",
  ]) as CryptoKeyPair;
  assertEquals(CryptoKey.exportNodeMaterial(x448.publicKey).type, "public");
  assertEquals(CryptoKey.exportNodeMaterial(x448.privateKey).type, "private");

  // ML-DSA exposes the seeded private key.
  const ml = await subtle.generateKey({ name: "ML-DSA-65" }, true, [
    "sign",
    "verify",
  ]) as CryptoKeyPair;
  const mlPriv = CryptoKey.exportNodeMaterial(ml.privateKey);
  assertEquals(mlPriv.type, "private");
  assert(mlPriv.data.length > 0);

  // Non-keys and algorithms without node material are rejected.
  let notKey: unknown;
  try {
    CryptoKey.exportNodeMaterial({});
  } catch (error) {
    notKey = error;
  }
  assert(notKey instanceof TypeError);
  const mlKem = await subtle.generateKey({ name: "ML-KEM-768" }, true, [
    "encapsulateKey",
    "decapsulateKey",
    "encapsulateBits",
    "decapsulateBits",
  ]) as CryptoKeyPair;
  await rejects(
    (async () => CryptoKey.exportNodeMaterial(mlKem.publicKey))(),
    "ml-kem node material",
  );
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
    { keyType: "secret", algorithm: { name: "HMAC" }, keyData: { type: "secret" } },
    { keyType: "secret", algorithm: { name: "HMAC" }, keyData: "nope" },
  ];
  for (const data of bad) {
    let error: unknown;
    try {
      CryptoKey.fromCloneData(data);
    } catch (caught) {
      error = caught;
    }
    assert(error instanceof Error, `fromCloneData rejected ${JSON.stringify(data)}`);
  }
}

// Sanity: generated keys are distinct.
{
  const a = await subtle.importKey("raw", bytes(16, 1), { name: "AES-GCM" }, true, ["encrypt"]);
  const b = await subtle.importKey("raw", bytes(16, 2), { name: "AES-GCM" }, true, ["encrypt"]);
  const exportedA = Array.from(new Uint8Array(await subtle.exportKey("raw", a)));
  const exportedB = Array.from(new Uint8Array(await subtle.exportKey("raw", b)));
  assert(
    JSON.stringify(exportedA) !== JSON.stringify(exportedB),
    "distinct keys export distinct bytes",
  );
}

console.log("ok");
