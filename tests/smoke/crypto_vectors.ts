// deno-lint-ignore-file no-console
// Fixed vectors and provider-boundary failures for the aws-lc crypto paths.
// No external tools, services, or randomly generated expected results at runtime.
import { assert, assertEquals, assertRejects } from "./assert.ts";

const subtle = crypto.subtle;
const hex = (value: string) => {
  assert(value.length % 2 === 0);
  return Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
};
const base64 = (value: string) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const toHex = (value: ArrayBuffer | Uint8Array): string =>
  Array.from(new Uint8Array(value), (b) => b.toString(16).padStart(2, "0"))
    .join("");
const text = (value: string) => new TextEncoder().encode(value);
const base64url = (value: Uint8Array): string =>
  btoa(String.fromCharCode(...value)).replaceAll("+", "-").replaceAll("/", "_")
    .replaceAll("=", "");

// Length-preserving mutations keep the surrounding DER syntactically valid,
// so these tests reach provider/algorithm checks rather than a truncated TLV.
function replaceDerBytes(data: Uint8Array, before: string, after: string) {
  assertEquals(before.length, after.length);
  const encoded = toHex(data);
  assert(encoded.includes(before));
  assertEquals(encoded.indexOf(before), encoded.lastIndexOf(before));
  return hex(encoded.replace(before, after));
}

// NIST SP 800-38A F.2: first plaintext block, with WebCrypto's mandatory
// PKCS#7 padding. The extra block (and empty-message answers) were checked
// with `openssl enc -aes-{128,192,256}-cbc -K KEY -iv IV -nosalt`.
for (
  const [keyHex, ciphertext, emptyCiphertext] of [
    [
      "2b7e151628aed2a6abf7158809cf4f3c",
      "7649abac8119b246cee98e9b12e9197d8964e0b149c10b7b682e6e39aaeb731c",
      "c84af0b613435d5d9182801a9bd9320b",
    ],
    [
      "8e73b0f7da0e6452c810f32b809079e562f8ead2522c6b7b",
      "4f021db243bc633d7178183a9fa071e8a647f1643b94812a175a13c8fa2014b2",
      "848a6fa7d2b3567bf57371a1a030e9de",
    ],
    [
      "603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4",
      "f58c4c04d6e5f1ba779eabfb5f7bfbd6485a5c81519cf378fa36d42b8547edc0",
      "7e9248e5d829ca7593f0c549db2f5b8c",
    ],
  ]
) {
  const key = await subtle.importKey("raw", hex(keyHex), "AES-CBC", false, [
    "encrypt",
    "decrypt",
  ]);
  const algorithm = {
    name: "AES-CBC",
    iv: hex("000102030405060708090a0b0c0d0e0f"),
  };
  for (
    const [plaintext, expected] of [
      ["6bc1bee22e409f96e93d7e117393172a", ciphertext],
      ["", emptyCiphertext],
    ]
  ) {
    assertEquals(
      toHex(await subtle.encrypt(algorithm, key, hex(plaintext))),
      expected,
    );
    assertEquals(
      toHex(await subtle.decrypt(algorithm, key, hex(expected))),
      plaintext,
    );
  }
  // Corrupt the preceding CBC block so the final padding byte becomes 0x11.
  const badPadding = hex(ciphertext);
  badPadding[15] ^= 1;
  for (
    const invalid of [
      badPadding,
      new Uint8Array(0),
      hex(ciphertext).subarray(1),
    ]
  ) {
    await assertRejects(
      () => subtle.decrypt(algorithm, key, invalid),
      "OperationError",
    );
  }
}

// GCM specification's empty-message cases, including AES-192, exercise
// zero-length output buffers and tag-only decrypts through EVP.
for (
  const [keyLength, tag] of [
    [16, "58e2fccefa7e3061367f1d57a4e7455a"],
    [24, "cd33b28ac773f74ba00ed1f312572435"],
    [32, "530f8afbc74536b9a963b4f1c4cb738b"],
  ] as const
) {
  const key = await subtle.importKey(
    "raw",
    new Uint8Array(keyLength),
    "AES-GCM",
    false,
    [
      "encrypt",
      "decrypt",
    ],
  );
  const algorithm = { name: "AES-GCM", iv: new Uint8Array(12) };
  assertEquals(
    toHex(await subtle.encrypt(algorithm, key, new Uint8Array(0))),
    tag,
  );
  assertEquals((await subtle.decrypt(algorithm, key, hex(tag))).byteLength, 0);
}

// McGrew/Viega GCM test case 5: 64-bit IV, AAD, and a partial last block.
// https://csrc.nist.gov/CSRC/media/Projects/Block-Cipher-Techniques/documents/BCM/Proposed-Modes/gcm/gcm-spec.pdf
{
  const key = await subtle.importKey(
    "raw",
    hex("feffe9928665731c6d6a8f9467308308"),
    "AES-GCM",
    false,
    [
      "encrypt",
      "decrypt",
    ],
  );
  const iv = hex("cafebabefacedbad");
  const additionalData = hex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
  const plaintext = hex(
    "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a72" +
      "1c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
  );
  const ciphertext =
    "61353b4c2806934a777ff51fa22a4755699b2a714fcdc6f83766e5f97b6c7423" +
    "73806900e49f24b22b097544d4896b424989b5e1ebac0f07c23f4598";
  const tag = "3612d2e79e3b0785561be14aaca2fccb";
  for (const tagLength of [32, 64, 96, 104, 112, 120, 128]) {
    const algorithm = { name: "AES-GCM", iv, additionalData, tagLength };
    const expected = hex(ciphertext + tag.slice(0, tagLength / 4));
    assertEquals(
      toHex(await subtle.encrypt(algorithm, key, plaintext)),
      toHex(expected),
    );
    assertEquals(
      toHex(await subtle.decrypt(algorithm, key, expected)),
      toHex(plaintext),
    );
    const wrongAad = additionalData.slice();
    wrongAad[0] ^= 1;
    const wrongIv = iv.slice();
    wrongIv[0] ^= 1;
    const wrongTag = expected.slice();
    wrongTag[wrongTag.length - 1] ^= 1;
    for (
      const [params, data] of [
        [{ ...algorithm, additionalData: wrongAad }, expected],
        [{ ...algorithm, iv: wrongIv }, expected],
        [algorithm, wrongTag],
        [algorithm, new Uint8Array(tagLength / 8 - 1)],
      ] as const
    ) {
      await assertRejects(
        () => subtle.decrypt(params, key, data),
        "OperationError",
      );
    }
  }
  for (const operation of ["encrypt", "decrypt"] as const) {
    await assertRejects(
      () =>
        subtle[operation](
          { name: "AES-GCM", iv: new Uint8Array(0) },
          key,
          plaintext,
        ),
      "OperationError",
    );
  }
}

// Independent 13-bit counter-wrap answer: encrypt these explicit counter
// blocks with `openssl enc -aes-128-ecb -K 2b7e...f3c -nopad -nosalt`:
// f0f1f2f3f4f5f6f7f8f9fafbfcfdffff, ...fcfde000, ...fcfde001.
// Only 33 bytes are used, covering both non-byte-aligned carry and a tail.
{
  const key = await subtle.importKey(
    "raw",
    hex("2b7e151628aed2a6abf7158809cf4f3c"),
    "AES-CTR",
    false,
    [
      "encrypt",
      "decrypt",
    ],
  );
  const algorithm = {
    name: "AES-CTR",
    counter: hex("f0f1f2f3f4f5f6f7f8f9fafbfcfdffff"),
    length: 13,
  };
  const expected = hex(
    "86b808b2ca53c5e12be2552d4457a575442712a64da89e93bf42ef5f87798d41f3",
  );
  assertEquals(
    toHex(await subtle.encrypt(algorithm, key, new Uint8Array(33))),
    toHex(expected),
  );
  assertEquals(
    toHex(await subtle.decrypt(algorithm, key, expected)),
    "00".repeat(33),
  );
}

// RFC 3394 input-size constraints, not just its integrity check (covered
// by crypto_keys.ts). HMAC permits non-AES-sized raw material for wrapping.
{
  const kek = await subtle.importKey(
    "raw",
    new Uint8Array(24),
    "AES-KW",
    false,
    [
      "wrapKey",
      "unwrapKey",
    ],
  );
  for (const size of [1, 8, 15, 17]) {
    const key = await subtle.importKey(
      "raw",
      new Uint8Array(size),
      { name: "HMAC", hash: "SHA-256" },
      true,
      ["sign"],
    );
    await assertRejects(
      () => subtle.wrapKey("raw", key, kek, "AES-KW"),
      "OperationError",
    );
  }
  for (const size of [0, 7, 8, 16, 23, 25]) {
    await assertRejects(
      () =>
        subtle.unwrapKey(
          "raw",
          new Uint8Array(size),
          kek,
          "AES-KW",
          "AES-GCM",
          false,
          ["encrypt"],
        ),
      "OperationError",
    );
  }
}

// RFC 6979 A.2.5-A.2.7, message "sample": independent verification for
// cross curve/hash combinations that use EVP, not the fixed safe-API pairs.
// P-521 integers are left-padded to WebCrypto's 66-byte coordinates.
for (
  const [namedCurve, hash, width, x, y, r, s] of [
    [
      "P-256",
      "SHA-512",
      32,
      "60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6",
      "7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299",
      "8496A60B5E9B47C825488827E0495B0E3FA109EC4568FD3F8D1097678EB97F00",
      "2362AB1ADBE2B8ADF9CB9EDAB740EA6049C028114F2460F96554F61FAE3302FE",
    ],
    [
      "P-384",
      "SHA-1",
      48,
      "EC3A4E415B4E19A4568618029F427FA5DA9A8BC4AE92E02E06AAE5286B300C64DEF8F0EA9055866064A254515480BC13",
      "8015D9B72D7D57244EA8EF9AC0C621896708A59367F9DFB9F54CA84B3F1C9DB1288B231C3AE0D4FE7344FD2533264720",
      "EC748D839243D6FBEF4FC5C4859A7DFFD7F3ABDDF72014540C16D73309834FA37B9BA002899F6FDA3A4A9386790D4EB2",
      "A3BCFA947BEEF4732BF247AC17F71676CB31A847B9FF0CBC9C9ED4C1A5B3FACF26F49CA031D4857570CCB5CA4424A443",
    ],
    [
      "P-521",
      "SHA-1",
      66,
      "1894550D0785932E00EAA23B694F213F8C3121F86DC97A04E5A7167DB4E5BCD371123D46E45DB6B5D5370A7F20FB633155D38FFA16D2BD761DCAC474B9A2F5023A4",
      "0493101C962CD4D2FDDF782285E64584139C2F91B47F87FF82354D6630F746A28A0DB25741B5B34A828008B22ACC23F924FAAFBD4D33F81EA66956DFEAA2BFDFCF5",
      "0343B6EC45728975EA5CBA6659BBB6062A5FF89EEA58BE3C80B619F322C87910FE092F7D45BB0F8EEE01ED3F20BABEC079D202AE677B243AB40B5431D497C55D75D",
      "0E7B0E675A9B24413D448B8CC119D2BF7B2D2DF032741C096634D6D65D0DBE3D5694625FB9E8104D3B842C1B0E2D0B98BEA19341E8676AEF66AE4EBA3D5475D5D16",
    ],
  ] as const
) {
  const pad = (value: string) => value.padStart(width * 2, "0");
  const point = hex("04" + pad(x) + pad(y));
  const key = await subtle.importKey(
    "raw",
    point,
    { name: "ECDSA", namedCurve },
    true,
    ["verify"],
  );
  const signature = hex(pad(r) + pad(s));
  const algorithm = { name: "ECDSA", hash };
  assert(
    await subtle.verify(algorithm, key, signature, text("sample")),
    `${namedCurve} RFC 6979`,
  );
  assertEquals(
    await subtle.verify(algorithm, key, signature, text("tampered")),
    false,
  );
  assertEquals(
    await subtle.verify(
      { ...algorithm, hash: "SHA-256" },
      key,
      signature,
      text("sample"),
    ),
    false,
  );
  for (
    const invalid of [
      signature.subarray(1),
      new Uint8Array([...signature, 0]),
      new Uint8Array(width * 2),
      new Uint8Array(width * 2).fill(255),
    ]
  ) {
    assertEquals(
      await subtle.verify(algorithm, key, invalid, text("sample")),
      false,
    );
  }
  // Correct tag and length, but (0, 0) is not on any of these curves.
  const offCurve = new Uint8Array(point.length);
  offCurve[0] = 4;
  const validSpki = new Uint8Array(await subtle.exportKey("spki", key));
  const spki = validSpki.slice();
  spki.set(offCurve, spki.length - offCurve.length);
  await assertRejects(
    () =>
      subtle.importKey(
        "spki",
        validSpki,
        {
          name: "ECDSA",
          namedCurve: namedCurve === "P-256" ? "P-384" : "P-256",
        },
        true,
        ["verify"],
      ),
    "DataError",
  );
  for (const [format, data] of [["raw", offCurve], ["spki", spki]] as const) {
    await assertRejects(
      () =>
        subtle.importKey(format, data, { name: "ECDSA", namedCurve }, true, [
          "verify",
        ]),
      "DataError",
    );
  }
  const jwk = await subtle.exportKey("jwk", key);
  const zero = base64url(new Uint8Array(width));
  await assertRejects(
    () =>
      subtle.importKey(
        "jwk",
        { ...jwk, x: zero, y: zero },
        { name: "ECDSA", namedCurve },
        true,
        ["verify"],
      ),
    "DataError",
  );
  await assertRejects(
    () =>
      subtle.importKey(
        "jwk",
        { ...jwk, key_ops: ["sign"], d: zero },
        { name: "ECDSA", namedCurve },
        true,
        ["sign"],
      ),
    "DataError",
  );
  if (namedCurve === "P-384") {
    // Replace secp384r1's OID with an unsupported curve OID.
    const unknownCurve = replaceDerBytes(
      validSpki,
      "06052b81040022",
      "06052b81040024",
    );
    await assertRejects(
      () =>
        subtle.importKey(
          "spki",
          unknownCurve,
          { name: "ECDSA", namedCurve },
          true,
          ["verify"],
        ),
      "DataError",
    );
  }
  if (namedCurve === "P-256") {
    // RFC 6979's matching private scalar supplies a valid PKCS#8 control.
    const d =
      "c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721";
    const privateKey = await subtle.importKey(
      "jwk",
      { ...jwk, key_ops: ["sign"], d: base64url(hex(d)) },
      { name: "ECDSA", namedCurve },
      true,
      ["sign"],
    );
    const privateDer = new Uint8Array(
      await subtle.exportKey("pkcs8", privateKey),
    );
    await assertRejects(
      () =>
        subtle.importKey(
          "pkcs8",
          privateDer,
          { name: "ECDSA", namedCurve: "P-384" },
          true,
          ["sign"],
        ),
      "DataError",
    );
    // Valid DER/curve parameters, but a zero private scalar is invalid.
    const zeroScalar = replaceDerBytes(
      privateDer,
      "0420" + d,
      "0420" + "00".repeat(32),
    );
    await assertRejects(
      () =>
        subtle.importKey(
          "pkcs8",
          zeroScalar,
          { name: "ECDSA", namedCurve },
          true,
          ["sign"],
        ),
      "DataError",
    );
    // DER ECDSA-Sig-Value is NOT WebCrypto's fixed-width signature format.
    assertEquals(
      await subtle.verify(
        algorithm,
        key,
        hex("3045022100" + r + "0220" + s),
        text("sample"),
      ),
      false,
    );
  }
}

// Fixed 1024-bit test-only key and independent OpenSSL 3 answers. Commands:
// openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:1024 -out rsa.pem
// openssl pkcs8 -topk8 -nocrypt -in rsa.pem -outform DER
// openssl pkey -in rsa.pem -pubout -outform DER
// openssl dgst -sha256 -sign rsa.pem -sigopt rsa_padding_mode:pss \
//   -sigopt rsa_pss_saltlen:{0,94} -sigopt rsa_mgf1_md:sha256 message
// openssl pkeyutl -encrypt -inkey rsa.pem -pkeyopt rsa_padding_mode:oaep \
//   -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 \
//   -pkeyopt rsa_oaep_label:000102ff -in message
const pkcs8 = base64(
  "MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGBAKHgtrnYIIjMAbQwb1q0XDy5lwqMwgUtY6J1WzLRDz4xKd7ZGEUg5m+C66lSmlrvh3QcC0sRIXGydVNQuKradvVesPRgZfOiT6i7yUwvZcnd01sbpWCLeRmtU4bWquo2t95ZnB/bdQoSlUU+HSazcPy9EqeulhXhxVvnKRcfeTXLAgMBAAECgYBNHJGOuADPiXbqUgRJjg8+Mh5cPS8Tbkq/Ee5up53+P0c1y+6+x2xeBFykXSAAX4gD7HQIv1FSKvOuy44cfVMaz35J61vCUdOEh/W8vkCFzgEMOBuHduLKm2VzqvUkrh8NMD026OlrJSwWalIUvOlrnZzvQBi6/VyQi8/shNc7eQJBANLlZdvmdA1mRfBQeV2etR+WA7SNX4x8iUy04X6tG+BCIdiFZv507oRAOAIruIBHCS2jE5wFeMk0GaWK5Mdd2QcCQQDEf43yStLGg/8cLOztwzXJDHEy9ZmBxtD1y8uYD4Vxzz8Y4ud8+3t31lzti7US3LwPvz5r/ueeN4RtphlPo2AdAkBZntZcTmB+2TlbWDdbC3iYxZ0pevJhtwJ5sFwrAtFXyYKsinQsKfC6Drg+Y+nxyT4jQKuyn7imeBd1+8Ig3sa9AkAQ1p1jVeYZ/NWvpGnpNgE16UsKAuHUrSTa60vXC/1zcz8E8uzDWQmLi2MLOB2cMC4ta0X+Gynd9QP0IXepy2ZBAkEAzTbQBSF1wEE1clWxd3x7woOAlzJ1U8ehqA/25B1ru61VO+kTKwpeRgFtzfJbuyKyxLGO/aDHMj1MQN3+R6P/EA==",
);
const spki = base64(
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCh4La52CCIzAG0MG9atFw8uZcKjMIFLWOidVsy0Q8+MSne2RhFIOZvguupUppa74d0HAtLESFxsnVTULiq2nb1XrD0YGXzok+ou8lML2XJ3dNbG6Vgi3kZrVOG1qrqNrfeWZwf23UKEpVFPh0ms3D8vRKnrpYV4cVb5ykXH3k1ywIDAQAB",
);
const message = text("aws-lc WebCrypto coverage");
const pssSignatures = [
  [
    0,
    "8772442da3a7c1be73e7387fd178d45d7b5079be4489f02672acdda7bd62ad35751ff1e2c42b75ec07f611d31e704c6f8f3f5c61aa32ad2b43711451c8d8488b289af1865ee4e17bbc285f77b74b6d971859247bae1f938f05cc0c233854a73f800a01488555ab890c76078df73c239ec0e9a0c3af3327a872a0c6311ed6137b",
  ],
  [
    94,
    "91d17d111d1d2d03a584a824de5a4219cb5c465763428b8a0180355539faef9671d0c8cb452ef0250b1fdb462b6db189d5621b8d57f7913fe41d77889a78a5f65eec08e91656e18ed6a1640eca8d0f3d67fb54d469e505691deb6af1472cccb7bb7e48bb077b80060c8e6b1c649c81b9589f2b006d96d301a9fb1233faa82fd5",
  ],
] as const;
{
  const algorithm = { name: "RSA-PSS", hash: "SHA-256" };
  const publicKey = await subtle.importKey("spki", spki, algorithm, true, [
    "verify",
  ]);
  const privateKey = await subtle.importKey("pkcs8", pkcs8, algorithm, true, [
    "sign",
  ]);
  for (const [saltLength, expected] of pssSignatures) {
    const params = { name: "RSA-PSS", saltLength };
    const signature = hex(expected);
    assert(await subtle.verify(params, publicKey, signature, message));
    assertEquals(
      await subtle.verify(params, publicKey, signature, text("tampered")),
      false,
    );
    assertEquals(
      await subtle.verify(
        { ...params, saltLength: saltLength + 1 },
        publicKey,
        signature,
        message,
      ),
      false,
    );
    assertEquals(
      await subtle.verify(params, publicKey, signature.subarray(1), message),
      false,
    );
    signature[0] ^= 1;
    assertEquals(
      await subtle.verify(params, publicKey, signature, message),
      false,
    );
    const signed = await subtle.sign(params, privateKey, message);
    assertEquals(signed.byteLength, 128);
    assert(await subtle.verify(params, publicKey, signed, message));
    // Salt-free PSS is deterministic; do not merely self-roundtrip it.
    if (saltLength === 0) assertEquals(toHex(signed), expected);
  }
  // emLen - hLen - 2 = 128 - 32 - 2 = 94 is the maximum salt length.
  // WebCrypto 21.4.1 step 3 requires OperationError on signing failure,
  // including when the salt length exceeds the provider's integer range.
  for (const saltLength of [95, 0x7fffffff, 0x80000000, 0xffffffff]) {
    await assertRejects(
      () => subtle.sign({ name: "RSA-PSS", saltLength }, privateKey, message),
      "OperationError",
    );
    assertEquals(
      await subtle.verify(
        { name: "RSA-PSS", saltLength },
        publicKey,
        hex(pssSignatures[0][1]),
        message,
      ),
      false,
    );
  }
  // Values outside the WebIDL unsigned-long range remain TypeErrors.
  for (const saltLength of [-1, 0x100000000]) {
    await assertRejects(
      () => subtle.sign({ name: "RSA-PSS", saltLength }, privateKey, message),
      "TypeError",
    );
  }
}
{
  const algorithm = { name: "RSA-OAEP", hash: "SHA-256" };
  const publicKey = await subtle.importKey("spki", spki, algorithm, false, [
    "encrypt",
  ]);
  const privateKey = await subtle.importKey("pkcs8", pkcs8, algorithm, false, [
    "decrypt",
  ]);
  const params = { name: "RSA-OAEP", label: hex("000102ff") };
  const ciphertext = hex(
    "2d033c43d4cc36d984e5ed1a10ba50720e52d5595ab4ec84e51ca5fe22a9402082e26a5948208563283de3dc183e73b9db66693337c3b9111446d2227ddf921599594bfd0477cf8f8cebc7ea9fbc6a06018a2213b83412164c46351e36ea3f9829b6844088c0276e791cd85448d48dcf90078fe6c6852ec6e102d1706a31c411",
  );
  assertEquals(
    toHex(await subtle.decrypt(params, privateKey, ciphertext)),
    toHex(message),
  );
  for (const label of [new Uint8Array(0), hex("000102fe")]) {
    await assertRejects(
      () => subtle.decrypt({ ...params, label }, privateKey, ciphertext),
      "OperationError",
    );
  }
  const tampered = ciphertext.slice();
  tampered[0] ^= 1;
  for (
    const invalid of [tampered, ciphertext.subarray(1), new Uint8Array(129)]
  ) {
    await assertRejects(
      () => subtle.decrypt(params, privateKey, invalid),
      "OperationError",
    );
  }
  // k - 2*hLen - 2 = 62 bytes: last valid and first invalid input size.
  const boundary = new Uint8Array(62).fill(0xa5);
  assertEquals(
    toHex(
      await subtle.decrypt(
        params,
        privateKey,
        await subtle.encrypt(params, publicKey, boundary),
      ),
    ),
    toHex(boundary),
  );
  await assertRejects(
    () => subtle.encrypt(params, publicKey, new Uint8Array(63)),
    "OperationError",
  );
}

// A valid 512-bit key cannot fit SHA-384/SHA-512 DigestInfo plus padding.
// This is an operation failure, not malformed key material.
for (const hash of ["SHA-256", "SHA-384", "SHA-512"]) {
  const algorithm = {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 512,
    publicExponent: hex("010001"),
    hash,
  };
  const pair = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
  if (hash === "SHA-256") {
    const signature = await subtle.sign(algorithm, pair.privateKey, message);
    assert(await subtle.verify(algorithm, pair.publicKey, signature, message));
  } else {
    await assertRejects(
      () => subtle.sign(algorithm, pair.privateKey, message),
      "OperationError",
    );
  }
}

// DER can be structurally valid but contain a key the provider must reject.
// Replace exactly one ASN.1 INTEGER 65537 with the invalid even exponent
// 65536, preserving lengths and canonical positive-integer encodings.
{
  const algorithm = { name: "RSA-PSS", hash: "SHA-256" };
  for (
    const [format, data, usage] of [["spki", spki, "verify"], [
      "pkcs8",
      pkcs8,
      "sign",
    ]] as const
  ) {
    await assertRejects(
      () =>
        subtle.importKey(
          format,
          replaceDerBytes(data, "0203010001", "0203010000"),
          algorithm,
          true,
          [
            usage,
          ],
        ),
      "DataError",
    );
    await assertRejects(
      () =>
        subtle.importKey(
          format,
          new Uint8Array([...data, 0]),
          algorithm,
          true,
          [usage],
        ),
      "DataError",
    );
    const key = await subtle.importKey(format, data, algorithm, true, [usage]);
    const jwk = await subtle.exportKey("jwk", key);
    await assertRejects(
      () =>
        subtle.importKey("jwk", { ...jwk, e: "AQAA" }, algorithm, true, [
          usage,
        ]),
      "DataError",
    );
  }
  for (
    const publicExponent of [
      new Uint8Array(0),
      hex("00"),
      hex("01"),
      hex("02"),
      hex("04"),
      hex("0100000001"),
    ]
  ) {
    await assertRejects(
      () =>
        subtle.generateKey(
          { ...algorithm, modulusLength: 1024, publicExponent },
          false,
          ["sign", "verify"],
        ),
      "OperationError",
    );
  }
  for (const modulusLength of [128, 0x80000000]) {
    await assertRejects(
      () =>
        subtle.generateKey(
          { ...algorithm, modulusLength, publicExponent: hex("010001") },
          false,
          ["sign", "verify"],
        ),
      "OperationError",
    );
  }
}

console.log("ok");
