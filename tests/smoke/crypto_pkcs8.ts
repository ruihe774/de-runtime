/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// RFC 5958 v2 wrappers must not limit the provider's RSA/EC key support.
import { assert, assertEquals, assertRejects } from "./assert.ts";

const subtle = crypto.subtle;
const message = new Uint8Array([1, 2, 3]);
// One Attribute: OID 1.2.3 with a SET containing NULL.
const attributes = new Uint8Array([
  0xa0, 0x0a, 0x30, 0x08, 0x06, 0x02, 0x2a, 0x03, 0x31, 0x02, 0x05, 0x00,
]);

function der(tag: number, contents: Uint8Array) {
  let length = contents.length;
  const encodedLength = [];
  while (length) {
    encodedLength.unshift(length & 255);
    length >>>= 8;
  }
  return new Uint8Array([
    tag,
    ...(contents.length < 128
      ? [contents.length]
      : [128 + encodedLength.length, ...encodedLength]),
    ...contents,
  ]);
}

function readDer(bytes: Uint8Array, offset = 0) {
  const tag = bytes[offset++];
  let length = bytes[offset++];
  if (length & 128) {
    const count = length & 127;
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[offset++];
  }
  return {
    tag,
    contents: bytes.slice(offset, offset + length),
    end: offset + length,
  };
}

function fields(document: ArrayBuffer | Uint8Array): Uint8Array[] {
  const sequence = readDer(new Uint8Array(document));
  assertEquals(sequence.tag, 0x30);
  const result = [];
  for (let offset = 0; offset < sequence.contents.length;) {
    const field = readDer(sequence.contents, offset);
    result.push(sequence.contents.slice(offset, field.end));
    offset = field.end;
  }
  return result;
}

function publicBits(spki: ArrayBuffer): Uint8Array {
  const bitString = readDer(fields(spki)[1]);
  assertEquals(bitString.tag, 0x03);
  assertEquals(bitString.contents[0], 0);
  return bitString.contents;
}

function v2(pkcs8: ArrayBuffer, bits: Uint8Array, withAttributes = false) {
  const key = fields(pkcs8);
  return der(
    0x30,
    new Uint8Array([
      0x02,
      0x01,
      0x01, // Version v2 (INTEGER 1).
      ...key[1],
      ...key[2],
      ...(withAttributes ? attributes : []),
      ...der(0x81, bits), // [1] IMPLICIT BIT STRING, including unused-bit count.
    ]),
  );
}

function malformedEnvelopes(pkcs8: ArrayBuffer, bits: Uint8Array) {
  const original = fields(pkcs8);
  const extended = fields(v2(pkcs8, bits));
  const sequence = (...parts: Uint8Array[]) =>
    der(0x30, new Uint8Array(parts.flatMap((part) => Array.from(part))));
  return [
    sequence(...original, attributes, attributes),
    sequence(...extended.slice(0, 3), attributes, attributes, extended[3]),
    sequence(...extended, attributes),
    sequence(...extended, der(0xa1, der(0x03, bits))),
    sequence(...extended, der(0x81, bits)),
  ];
}

function assertBytes(actual: ArrayBuffer, expected: ArrayBuffer) {
  assertEquals(
    Array.from(new Uint8Array(actual)),
    Array.from(new Uint8Array(expected)),
  );
}

for (const name of ["RSASSA-PKCS1-v1_5", "RSA-PSS", "RSA-OAEP"]) {
  const usages: KeyUsage[] =
    name === "RSA-OAEP" ? ["encrypt", "decrypt"] : ["sign", "verify"];
  const privateUsages: KeyUsage[] =
    name === "RSA-OAEP" ? ["decrypt"] : ["sign"];
  const algorithm = {
    name,
    modulusLength: 1024,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  };
  const pair = (await subtle.generateKey(
    algorithm,
    true,
    usages,
  )) as CryptoKeyPair;
  const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
  const bits = publicBits(await subtle.exportKey("spki", pair.publicKey));
  for (const invalid of malformedEnvelopes(pkcs8, bits)) {
    await assertRejects(
      () => subtle.importKey("pkcs8", invalid, algorithm, true, privateUsages),
      "DataError",
    );
  }
  for (const withAttributes of [false, true]) {
    const key = await subtle.importKey(
      "pkcs8",
      v2(pkcs8, bits, withAttributes),
      algorithm,
      true,
      privateUsages,
    );
    assertEquals(
      await subtle.exportKey("jwk", key),
      await subtle.exportKey("jwk", pair.privateKey),
    );
    assertBytes(await subtle.exportKey("pkcs8", key), pkcs8);
    if (name === "RSA-OAEP") {
      const encrypted = await subtle.encrypt(name, pair.publicKey, message);
      assertBytes(await subtle.decrypt(name, key, encrypted), message.buffer);
    } else {
      const params = name === "RSA-PSS" ? { name, saltLength: 32 } : { name };
      const signature = await subtle.sign(params, key, message);
      assert(await subtle.verify(params, pair.publicKey, signature, message));
    }
  }
  // A different odd exponent is structurally valid but does not match the key.
  const mismatched = bits.slice();
  mismatched[mismatched.length - 1] ^= 2;
  for (const invalid of [mismatched, new Uint8Array([0, 0])]) {
    await assertRejects(
      () =>
        subtle.importKey(
          "pkcs8",
          v2(pkcs8, invalid),
          algorithm,
          true,
          privateUsages,
        ),
      "DataError",
    );
  }
}

for (const namedCurve of ["P-256", "P-384", "P-521"]) {
  for (const name of ["ECDSA", "ECDH"]) {
    const usages: KeyUsage[] =
      name === "ECDSA" ? ["sign", "verify"] : ["deriveBits"];
    const privateUsages: KeyUsage[] =
      name === "ECDSA" ? ["sign"] : ["deriveBits"];
    const algorithm = { name, namedCurve };
    const pair = (await subtle.generateKey(
      algorithm,
      true,
      usages,
    )) as CryptoKeyPair;
    const pkcs8 = await subtle.exportKey("pkcs8", pair.privateKey);
    const bits = publicBits(await subtle.exportKey("spki", pair.publicKey));
    for (const invalid of malformedEnvelopes(pkcs8, bits)) {
      await assertRejects(
        () =>
          subtle.importKey("pkcs8", invalid, algorithm, true, privateUsages),
        "DataError",
      );
    }
    const coordinateLength = (bits.length - 2) / 2;
    const compressed = new Uint8Array(2 + coordinateLength);
    compressed[1] = 2 | (bits[bits.length - 1] & 1);
    compressed.set(bits.subarray(2, 2 + coordinateLength), 2);
    for (const publicKey of [bits, compressed]) {
      const key = await subtle.importKey(
        "pkcs8",
        v2(pkcs8, publicKey, true),
        algorithm,
        true,
        privateUsages,
      );
      assertEquals(
        await subtle.exportKey("jwk", key),
        await subtle.exportKey("jwk", pair.privateKey),
      );
      const expected = der(
        0x30,
        new Uint8Array([
          ...fields(pkcs8).flatMap((field) => Array.from(field)),
          ...attributes,
        ]),
      );
      assertBytes(await subtle.exportKey("pkcs8", key), expected.buffer);
      if (name === "ECDSA") {
        const params = { name, hash: "SHA-256" };
        const signature = await subtle.sign(params, key, message);
        assert(await subtle.verify(params, pair.publicKey, signature, message));
      } else {
        const params = { name, public: pair.publicKey };
        assertBytes(
          await subtle.deriveBits(params, key, 128),
          await subtle.deriveBits(params, pair.privateKey, 128),
        );
      }
    }
    // Negating y gives another valid point, but not this private key's point.
    const mismatched = compressed.slice();
    mismatched[1] ^= 1;
    const hybrid = bits.slice();
    hybrid[1] = 6 | (bits[bits.length - 1] & 1);
    for (const invalid of [mismatched, hybrid, new Uint8Array([0, 0])]) {
      await assertRejects(
        () =>
          subtle.importKey(
            "pkcs8",
            v2(pkcs8, invalid),
            algorithm,
            true,
            privateUsages,
          ),
        "DataError",
      );
    }
  }
}

console.log("ok");
