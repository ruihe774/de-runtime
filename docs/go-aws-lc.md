> Record of moving WebCrypto from the RustCrypto crates to AWS-LC, done on branch `go-aws-lc` and shipped in
> 2.9.8+post.2. Commit subjects below are the ones that implemented it. The exploratory OpenSSL/quinn notes this
> supersedes were kept in `docs/openssl-spike.md`, now removed; their conclusion is summarised under "Alternatives".

# Moving WebCrypto to AWS-LC

The workspace used to pull roughly thirty pre-1.0 RustCrypto crates (`aes`, `rsa`, `p256/384/521`, `hmac`,
`sha2`, …) alongside `aws-lc-rs`/`aws-lc-sys`, which TLS already used as the rustls `CryptoProvider` and
WebCrypto used for ChaCha20-Poly1305, Ed25519, ML-DSA, ML-KEM, HKDF/PBKDF2/HMAC and ECDH/ECDSA. Having two
crypto implementations — and two places to audit, update and fix — was the problem.

The outcome: **one crypto provider.** All WebCrypto operations and key validation run on AWS-LC (`aws-lc-rs`,
plus `aws-lc-sys` where the safe API has gaps). No first-party crate declares a RustCrypto implementation
crate. TLS and QUIC are unchanged (rustls + the aws-lc provider); the only RustCrypto crates left are the
*format* crates `der`, `pkcs1`, `pkcs8` and `spki`, which encode/decode ASN.1 and perform no cryptographic
operation.

## Alternatives

Migrating TLS and WebCrypto to system OpenSSL was spiked first (`openssl`, `rustls-openssl`, and quinn over it;
all in `/tmp`). It worked — a handshake succeeded and quinn negotiated ALPN over `libssl.so.3` — but was
rejected:

- it bets on `rustls-openssl`, a young single-maintainer provider, and makes runtime behaviour depend on the
  distro's OpenSSL;
- the headline benefit, "no rebuild for crypto CVE fixes", matters less when we build and ship the binary
  ourselves;
- the WebCrypto port to `openssl`/`openssl-sys` is just as large.

The accepted cost is the one OpenSSL was meant to avoid: AWS-LC stays statically linked, so a crypto CVE means
bump, rebuild and re-ship. That makes prompt AWS-LC updates a release-process obligation.

## Boundary rule: what was kept

A registered algorithm is kept **iff it is required by the WebCrypto spec, as evidenced by non-tentative WPT
coverage**. Tentative-only coverage meant removal. This is mechanical rather than a per-algorithm judgement:
no major browser implements the tentative set, so interoperable web content cannot depend on it.

Kept: SHA-1/256/384/512, RSASSA-PKCS1-v1_5, RSA-PSS, RSA-OAEP, ECDSA, ECDH (P-256/384/521),
AES-CTR/CBC/GCM/KW, HMAC, HKDF, PBKDF2, and Ed25519/X25519 (from Secure Curves, merged into the spec and
shipped in browsers).

Dropped (commit `cc96a75ca4`), since their WPT coverage is `*.tentative.*` only:

| Proposal item | Registry names removed |
|---|---|
| ML-KEM [FIPS-203] | `ML-KEM-512/768/1024`, plus `encapsulateKey`/`encapsulateBits`/`decapsulateKey`/`decapsulateBits` |
| ML-DSA [FIPS-204] | `ML-DSA-44/65/87` |
| SLH-DSA [FIPS-205] | all twelve `SLH-DSA-SHA2/SHAKE-*` |
| AES-OCB [RFC7253] | `AES-OCB` |
| ChaCha20-Poly1305 [RFC8439] | `ChaCha20-Poly1305` |
| SHA3 [FIPS-202] | `SHA3-256/384/512` |
| cSHAKE/KMAC [SP800-185] | `cSHAKE128/256`, `KMAC128/256` |
| TurboSHAKE/KT [RFC9861] | `TurboSHAKE128/256`, `KT128/256` (incl. `KangarooTwelve`) |
| Argon2 [RFC9106] | `Argon2i/d/id` |

`getPublicKey` goes with the same set. `SubtleCrypto.supports()` stays as a pure registry lookup over the
survivors (no crypto exposure). `X448` is not modern-algos but fails the same tentative-only test and has no
browser support, so it was dropped separately; that also allowed deleting `libs/crypto`
(`deno_crypto_provider`), whose only consumer was `ext/crypto/x448.rs`. This is a breaking change: the removed
names now throw `NotSupportedError`, and it is called out in the release notes.

The dropped algorithms were the only users of `fips203`, `fips205`, `argon2`, `ocb3`, `tiny-keccak`,
`sha3`, `curve25519-dalek`, `x25519-dalek` and `ed448-goldilocks`; all left the tree.

## Implementation, stage by stage

Order was **shrink first, then port** — removing the tentative algorithms halved the surface the port had to
cover.

1. **Shrink** (`cc96a75ca4`). Remove the registry entries, WebIDL/JS and implementation branches
   (`mldsa.rs`, `mlkem.rs`, `slhdsa.rs`, `x448.rs`, XOF paths, OCB/ChaCha branches, Argon2, KMAC), delete
   `libs/crypto`, and trim the crypto smoke test to the surviving registry.
2. **Spike the awkward corners** of the surviving surface against `aws-lc-rs` in `/tmp` (21 tests, no tree
   changes). Every corner had at least one proven route with no RustCrypto implementation crate. This settled
   the two design questions that shaped stage 3:
   - **AES-GCM** needs `aws-lc-sys` EVP: the safe `aead` API fixes nonces at 12 bytes (`From<&[u8; 16]>`
     silently truncates) and cannot decrypt a truncated tag. One EVP helper covers every IV length and every
     tag length (32–128 bits) in both directions.
   - **ECDSA** needs `EVP_DigestSign`/`EVP_DigestVerify` for cross pairings: the safe algorithms are tied to
     one digest per curve, while WebCrypto allows any hash with any curve.
   - AES-CTR can stay on the safe API with a hand-rolled counter; RSA JWK private export can read the PKCS#1
     integers through a `der` structure; RSA keys below the safe API's 2048-bit floor and keygen outside its
     fixed sizes need `aws-lc-sys` `EVP_PKEY`.
3. **Port** (`51c71b06c2`, revised by `09fb2b7b9d`). Replace the RustCrypto implementation crates with
   `aws-lc-rs`, add `ext/crypto/evp.rs` for the sys surface, `ext/crypto/key_wrap.rs` for AES-KW, and
   `ext/crypto/formats.rs` for ASN.1. The workspace `aws-lc-sys` requirement was aligned to 0.47.0 so the
   direct and `aws-lc-rs`-transitive dependencies resolve to a single sys crate (1.19.0/0.47.0, as spiked).
4. **Sweep stragglers** (`593a599187`). `ext/net/quic.rs` (WebTransport certificate fingerprints) and
   `cli/remote.rs` (module-cache file name and body hash) move to `aws_lc_rs::digest`. The hex output is
   byte-identical, so caches written by earlier builds remain valid. Remove the unused RustCrypto workspace
   entries.
5. **Test bookkeeping** (`6e73337a07`), then review and hardening (`768adf58d5`, `2bf224877d`, `07bed67490`,
   `70182a6496`, `5fa5fc7689`, `c1ffd676e4`).

## Design details worth keeping

**Formats.** The `der` crate was initially the only RustCrypto dependency permitted: ASN.1 encode/decode is
not a cryptographic operation, and hand-writing a DER parser over attacker-controlled key/signature bytes
would re-derive cases `der` already handles (long-form lengths for P-521, INTEGER sign prefixes, over-wide
integers, trailing data). The port first re-expressed SPKI/PKCS#8/PKCS#1 locally; the revision composed the
`spki`/`pkcs8`/`pkcs1` crates instead, restoring PKCS#8 v2 public keys and attribute-bearing documents. Later
(`768adf58d5`) they were bumped to the 0.8 line (`der` 0.8.3, `pkcs1` 0.8.0, `pkcs8` 0.11.0, `spki` 0.8.1).
That migration was type-level only: structures became generic over their components with `*Ref` aliases, and
the output bytes stayed identical.

**Unsafe surface.** `ext/crypto/evp.rs` centralises RAII wrappers (`EvpPkey`, `EvpMdCtx`, `EvpPkeyCtx`,
`EvpCipherCtx`) and is confined to AES-GCM, ECDSA digest-sign/verify, and RSA parse/keygen/sign/verify/OAEP.
`ext/crypto/key_wrap.rs` owns an `AES_KEY` schedule, cleansed on drop, for `AES_wrap_key`/`AES_unwrap_key`.
Everything else is the safe `aws-lc-rs` API.

**AES-GCM.** Encrypt and decrypt both go through EVP with GET/SET_TAG and SET_IVLEN, replacing the old
`tagLength != 128` decrypt rejection. This fixes two live bugs: truncated-tag decrypt (WPT `aes_gcm`) and
non-12-byte IVs (WPT `aes_gcm_256_iv`), including `SubtleCrypto.supports()` agreeing with encrypt/decrypt. An
empty IV is rejected at the subtle layer with `OperationError`.

**AES-CTR.** AWS-LC only exposes full 128-bit CTR increments, so the counter is formed in Rust: the low
`length` bits increment modulo 2^length, the high bits stay fixed, blocks are encrypted with one AES-ECB call
and XORed. Counter widths 1–128 work, wrapping through zero is valid if the input stays within one counter
period; input spanning more than 2^length blocks is rejected before any keystream is produced
(`2bf224877d`), since reusing the keystream would be a real break.

**AES-KW.** The hand-written RFC 3394 loop was replaced by AWS-LC's `AES_wrap_key`/`AES_unwrap_key`
(`09fb2b7b9d`) because the safe `key_wrap` API only offers AES-128/256 KEKs while WebCrypto also requires
AES-192. AWS-LC also enforces the length rules and constant-time IV check: plaintext below 16 bytes is
rejected, and length/integrity failures report `OperationError` instead of `TypeError`
(`CryptoError::DataInvalidSize` was removed).

**RSA.** Private keys below 2048 bits import and operate through `EVP_PKEY` (WPT positively imports 1024-bit
keys). With the revision (`51c71b06c2`), keygen uses EVP for sizes outside the safe API's fixed list and
exponents 3/65537; length review then narrowed this (`07bed67490`): AWS-LC rounds non-multiples of 128 down,
so those requests now fail with `OperationError` rather than returning a shorter key than
`CryptoKey.algorithm.modulusLength` claims. JWK private export reads d/p/q/dP/dQ/qInv through `pkcs1` over the
key's DER bytes. Signing failures (RSA-PSS `5fa5fc7689`, RSASSA-PKCS1-v1_5 `c1ffd676e4`) report
`OperationError` per WebCrypto §21; parse failures remain `InvalidKeyFormat`, and a truncated signature
verifies as `false` rather than throwing.

**EC.** Sign/verify run uniformly through EVP for all twelve curve/hash pairings, with raw↔DER ECDSA-Sig-Value
transcoding via `der`. Imports check SEC1 point tags and lengths (compressed and uncompressed accepted, hybrid
rejected per SEC1 §2.3.4 / RFC 5480 §2.2), and JWK private import validates `d` against `x`/`y`, so a
mismatch is rejected instead of the public key being derived from `d`.

**PKCS#8.** RFC 5958 v2 envelopes are normalised to v1 before provider validation while keeping the algorithm
identifier and private-key bytes; the optional outer public key must match, EC accepts compressed/uncompressed
points, and duplicate or misordered known fields reject (`c1ffd676e4`). EC retains the normalised envelope so
later signing, derivation and export keep working.

**OKP.** Ed25519/X25519 use the safe API throughout. X25519 `agree` with an all-zero peer key is already
rejected by AWS-LC, so the old manual Montgomery-identity check disappeared. PKCS#8 export now writes the inner
`CurvePrivateKey` OCTET STRING properly instead of patching a wrong length byte afterwards.

**Errors.** Dropped names: `NotSupportedError`. Provider failures: `OperationError` for keygen/signing/wrap
failures and `InvalidKeyFormat` for malformed key material; the removed `rsa`/`p256` error variants are gone.

## Tests

- `tests/smoke/crypto_keys.ts` (stage 1, extended in stage 3 and reviews) asserts the dropped names reject
  with `NotSupportedError`, `supports()` matches the surviving registry, the removed methods are absent, and
  the new parameter ranges work: truncated GCM tags, non-12-byte IVs, AES-CTR widths and period boundaries,
  AES-KW with a 192-bit KEK, ECDSA cross-hash, sub-2048-bit RSA and RSA size rejection.
  `tests/smoke/crypto_pkcs8.ts` covers PKCS#8 v2 normalisation and mismatched outer public keys;
  `tests/smoke/crypto_vectors.ts` pins fixed NIST/RFC 6979/OpenSSL vectors for AES, ECDSA, RSA-PSS and
  RSA-OAEP plus provider-boundary rejections (`70182a6496`).
- Upstream test files are unchanged (per CLAUDE.md). `tests/harness/expectations/unit.json` lists 107
  WebCrypto tests that fail by design: 69 in `webcrypto_test.ts`, 38 in `webcrypto_mldsa_test.ts`
  (`webcrypto_mldsa_test.ts` is listed test by test because two of its tests still pass). 102 name the dropped
  algorithm, 4 are X448, and 1 is `testAesGcmTagLength`, which asserts the old truncated-tag rejection fixed
  by this migration.
- `tests/wpt/runner/expectations/WebCryptoAPI.json` flipped 86 `*.tentative.*` leaves across 43 files (each in
  `.any` and `.any.worker`); no non-tentative entry changed.

Final verification on the branch: `cargo check`/`cargo clippy`/`cargo fmt --check` clean; 145 smoke checks;
8 Rust crypto unit tests; the upstream WebCrypto harness with 107 expected failures and none unexpected; and
the WebCryptoAPI WPT suite, 312 files, 0 failed.

## Consequences

- **AWS-LC updates are an obligation.** The implementation stays statically linked, as the RustCrypto crates
  were, so a crypto CVE needs a dependency bump and a new release (the migration did not change this).
  `aws-lc-rs = "1.18.2"` currently resolves to 1.19.0 / `aws-lc-sys` 0.47.0.
- **The dropped names are breaking.** They are documented in the 2.9.8+post.2 release notes, not shipped
  silently.
- **`ext/crypto` is a higher-conflict area for upstream merges.** The fork already accepts this pattern for
  other removed features; the single-provider tree keeps the conflict surface bounded.
- **TLS/QUIC untouched.** rustls still uses the aws-lc provider; `ring` remains transitively through
  `quinn-proto` (upstream's dependency), unused for handshakes.
- **Retained Cargo profile overrides.** `[profile.dev.package.sha2]` and both `num-bigint-dig` entries stay
  even though nothing depends on those crates; Cargo's unmatched-profile warnings are expected.
- **`deno_crypto_provider` (`libs/crypto`) is gone.**
