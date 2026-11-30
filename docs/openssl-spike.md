> Notes from evaluating a move off the RustCrypto/aws-lc ecosystem onto system OpenSSL, kept as a record for when (or if) this is implemented. Findings are from throwaway spikes in `/tmp/openssl-spike` and `/tmp/quinn-spike` (not in the tree); nothing was implemented. Environment: Ubuntu 26.04 (aarch64), rustc 1.95.0, system OpenSSL 3.5.5, workspace at `1ae4d3536a`.

# Migrating crypto/TLS to system OpenSSL

Motivation: the workspace pulls ~30 pre-1.0 crypto crates (`aes`, `rsa`, `p256/384/521`, `fips203/205`, `argon2`, …, plus `aws-lc-rs`/`aws-lc-sys` with a cmake build) and all crypto is statically linked, so any crypto CVE fix needs a rebuild. System OpenSSL 3.5 is an LTS (supported to 2030, next LTS 4.2 on a known schedule), is updated by the distro, and is dynamically linked.

Key distinction that makes this attractive: the new Rust dependencies (`openssl`, `openssl-sys`, `tokio-openssl`, `rustls-openssl`) are also pre-1.0, but they are *bindings*. An outdated binding over a distro-patched `libcrypto.so.3` is not a security issue the way an outdated crypto implementation is — the code that matters lives in the `.so` the distro updates. The residual risk in binding crates is correctness/FFI bugs, not stale cryptography. "No rebuild for security updates" holds within a soname (`libssl.so.3` covers all of 3.x); a soname bump (4.x) is a rare, scheduled migration with years of warning.

## Current state

Three layers, not one:

- TLS client+server: `rustls =0.23.46` with the `aws_lc_rs` provider, `webpki`/`webpki-roots` (Mozilla roots), `tokio-rustls`. `ext/tls` re-exports rustls types, consumed by `ext/net/ops_tls.rs`, `ext/fetch`, `ext/http`, `ext/websocket`, `cli/certs.rs`, `cli/remote.rs`. The aws-lc provider is installed in one place (`cli/main.rs:104`, `install_default()`) and directly referenced in a few spots (below).
- QUIC/WebTransport: `quinn` (`Cargo.lock`: quinn 0.11.12 / quinn-proto 0.11.19) via `quinn::crypto::rustls` in `ext/net/quic.rs`, with a custom `ServerFingerprints` verifier holding `aws_lc_rs::default_provider()` (`quic.rs:1342`).
- WebCrypto: the RustCrypto crates plus, already today, `aws-lc-rs` for ChaCha20-Poly1305, Ed25519, ML-DSA, ML-KEM, HKDF/PBKDF2/HMAC, ECDH/ECDSA (`ext/crypto`), and `libs/crypto` is already raw FFI to `aws-lc-sys`'s `EVP_PKEY`/`BIO` (AWS-LC's EVP API is a BoringSSL fork of OpenSSL's, so this crate should port almost mechanically).

## Spike 1: `openssl` crate against system OpenSSL

`/tmp/openssl-spike`: `openssl = 0.10.82`, `tokio-openssl = 0.6`, no `vendored` feature, built against the distro headers.

- Works: reports `OpenSSL 3.5.5`, `ldd` shows dynamic `libssl.so.3`/`libcrypto.so.3`. SHA-256, AES-256-GCM (AAD + tag), X448/Ed25519 keygen, `SslConnector` with ALPN all pass.
- OpenSSL 3.5 algorithm coverage is broad: `openssl list` shows ML-KEM-512/768/1024 (incl. hybrid `X25519MLKEM768`), ML-DSA-44/65/87, all SLH-DSA variants, KMAC128/256, Argon2i/d/id as KDFs, AES-OCB, AES-KW/KW-PAD, ChaCha20-Poly1305, HKDF/PBKDF2/scrypt. Almost everything this fork's WebCrypto exposes (incl. the non-standard ML-*/SLH-DSA/X448/SHA3/OCB additions) maps onto EVP.
- The safe Rust API lags the library, tediously but not fatally: no `Id::MLKEM768` constants; PQ keygen goes through `PKey::private_key_from_seed(..., KeyType::ML_KEM_768, ...)` (gated `#[cfg(ossl350)]`, works) or `EVP_PKEY_CTX_new_from_name`. Expect some `openssl-sys` FFI for the newest algorithms.
- Gaps: KangarooTwelve and cSHAKE128/256 (`ext/crypto/digest.rs`) have no OpenSSL EVP equivalent (KMAC is adjacent, not cSHAKE). Pragmatic option: keep tiny, stable `tiny-keccak` for just these. Argon2 exists as a provider KDF but without a tidy safe API.

## Spike 2: quinn over `rustls-openssl`

The plan does not replace rustls (so `deno_tls`'s API shape, custom verifiers, resumption, keylog all stay); it swaps rustls' `CryptoProvider` from aws-lc to `rustls-openssl`, which uses system OpenSSL for the crypto.

- `rustls-openssl = 0.4.2` requires `rustls ^0.23.20` (our `=0.23.46` satisfies it) and `openssl ^0.10.79`. Its `src/quic.rs` implements `quic::Algorithm` (packet + header protection keys) for all three TLS 1.3 suites; its default provider offers `X25519MLKEM768` first, then X25519/secp256r1/secp384r1, and runtime-filters suites/groups by what the loaded OpenSSL providers actually offer (`EVP_CIPHER_fetch`), so the same binary offers fewer groups on an older library.
- `/tmp/quinn-spike`: quinn `=0.11.8`, rustls `=0.23.46`, configs built with `builder_with_provider(Arc::new(rustls_openssl::default_provider()))`, converted with `QuicClientConfig::try_from`/`QuicServerConfig::try_from`, loopback connection using `tests/testdata/tls/localhost.crt` + `RootCA.pem`. **Result: handshake succeeds, ALPN negotiated, data delivered over a uni-stream; binary dynamically linked to `libssl.so.3`.** First attempt failed with `UnknownIssuer` until the test RootCA was trusted — i.e. the handshake crypto (HKDF, key schedule, header protection) was already working before cert validation passed.
- Verdict: **quinn works with `rustls-openssl`.** QUIC is only a blocker if rustls itself is replaced (e.g. by `tokio-openssl`), which this plan doesn't do.

## What a provider swap touches (if done)

| Site | Change |
|---|---|
| `cli/main.rs:104` | `aws_lc_rs::default_provider().install_default()` → `rustls_openssl::default_provider().install_default()`; all `builder()` sites downstream inherit it. |
| `ext/tls/lib.rs:488` | `aws_lc_rs::sign::any_supported_type(key)` (in `load_private_keys`) → provider `key_provider.load_private_key(...)`. OpenSSL `private_key_from_der` auto-detects PKCS#8/PKCS#1/SEC1; test all three PEM forms. |
| `ext/net/quic.rs:1342` | `ServerFingerprints`' stored provider → OpenSSL provider's `signature_verification_algorithms`. |
| `ext/fetch/tests.rs:682` | Same `install_default()` swap in tests. |
| `ext/http/lib.rs:1326` | One `aws_lc_rs::digest` SHA-1 use (WebCrypto phase, not TLS). |
| `Cargo.toml` | Drop `aws_lc_rs` feature from `rustls`, provider features from `tokio-rustls`/`hyper-rustls`; add `rustls-openssl = "0.4"`. |

WebCrypto proper (`ext/crypto`, `libs/crypto` onto `openssl`/`openssl-sys`) is a separate, larger phase — it's where most RustCrypto crates and the `aws-lc-sys` build actually leave the tree. Suggested order: provider swap first (small, validated by the TLS/QUIC harness + specs suites), WebCrypto second, keeping the current stack selectable via a Cargo feature until tests pass.

## Residual caveats

- **quinn-proto keeps a static provider for minor functions.** quinn-proto 0.11.x `crypto/rustls.rs` uses `ring`/`aws-lc-rs` AEAD directly for Retry/address-token AES-128-GCM and as its fallback `configured_provider()`, and quinn's Cargo features offer no provider-agnostic rustls switch (`rustls-aws-lc-rs` or `rustls-ring`; one is always compiled). So a small static crypto crate stays *linked* in the QUIC path, though unused for handshakes, until upstream quinn derives these from the configured provider. Prefer `rustls-ring` for the residual.
- **`rustls-openssl` is young** (first released 2024-11, 0.4.x, essentially one maintainer). It's binding + a thin Rust layer (TLS 1.3 key schedule, QUIC keys) atop OpenSSL primitives, with wycheproof tests. It's the one new point dependency; the fallback is implementing `CryptoProvider` in-tree (bounded trait surface, and the WebCrypto phase builds the in-house OpenSSL expertise anyway).
- **Runtime drift replaces controlled upgrades.** Distro OpenSSL changes (security levels, provider contents, a future 4.x soname) can alter behaviour between your releases; startup should assert a minimum OpenSSL version, and CI should run against the oldest supported distro OpenSSL, not the dev machine's. Certificate verification stays webpki/Mozilla-roots under this plan (it would only change with a full `tokio-openssl` rewrite, which is not proposed).
- **Portability:** system OpenSSL is a Linux-distro assumption. Every maintained distro is on OpenSSL 3.5 or a vendor-backported 3.x, but on pre-3.5 libraries the PQ groups simply disappear from TLS (WebCrypto PQ would need a runtime-version gate or a fallback); macOS/Windows have no system OpenSSL worth linking.

## Bottom line

Feasible and recommended in the hybrid form: keep rustls, swap its provider to `rustls-openssl` (spike-proven with quinn), then migrate WebCrypto to `openssl`. Cryptographic implementations become the distro's problem, on a supported LTS until 2030; what remains in-tree is bindings plus one token-AES remnant inside quinn-proto.

---

# Update: provider-agnostic quinn (quinn #2701 / rustls 0.24) spike

> Follow-up spike revisiting the "quinn-proto keeps a static provider" caveat above. Throwaway work: a clone of the PR branch in `/tmp/quinn-2701` (with a spike-only patch on a local `spike-no-provider` branch) and spike apps in `/tmp/qssl2701` / `/tmp/qssl2701-awslc`; nothing was implemented in any tree. Tested against quinn `main` (0.12.0), not this workspace's quinn 0.11.12 / rustls 0.23.46.

## Upstream state (found by searching both repos)

- **quinn [#2341](https://github.com/quinn-rs/quinn/issues/2341)** ("Support rustls feature without using ring or aws-lc-rs") is the open tracker for exactly this problem; the requester noted quinn-proto uses `ring` directly rather than through rustls. An earlier request, [#2253](https://github.com/quinn-rs/quinn/issues/2253), was closed, but contributor `ctz` there described half-finished work to make quinn's `crypto::rustls` use only `CryptoProvider` interfaces. His WIP branch (`jbp-retry-calculation-uses-rustls`, diverged, ~513 commits behind) implements the Retry-tag change plus a provider-HKDF-based HMAC key; it was never PR'd.
- **The technical blocker was on the rustls side, and is fixed on rustls `main`:** the Retry tag needs a raw 16-byte AES-128-GCM key, but rustls 0.23's `AeadKey` can only be constructed publicly from `[u8; 32]`. `ctz`'s rustls PR [#2369](https://github.com/rustls/rustls/pull/2369) ("to support some changes I want to make in quinn") was closed unmerged, but issue [#2853](https://github.com/rustls/rustls/issues/2853) — filed explicitly to enable a `rustls-no-provider` feature in quinn — was fixed by [#2859](https://github.com/rustls/rustls/pull/2859), adding `impl From<[u8; 16]> for AeadKey`. Verified: the impl is on rustls `main` but **not** in the latest 0.23.x release (v0.23.46, what current quinn pins), so it only ships with rustls 0.24.
- **Two alternative quinn PRs were rejected in favour of the provider-API route:** [#2632](https://github.com/quinn-rs/quinn/pull/2632) (direct OpenSSL backend in quinn; maintainer: "I'd definitely prefer to get [ctz's provider port] in first so we wouldn't have to deal with OpenSSL API directly in this crate") and [#2678](https://github.com/quinn-rs/quinn/pull/2678) (`rustls-no-provider` via RustCrypto `aes-gcm` for the Retry tag; maintainer unwilling to take even an optional RustCrypto dependency).
- **[#2701](https://github.com/quinn-rs/quinn/pull/2701)** ("Update rustls dependencies to upstream 0.24") is the live vehicle: it ports quinn to rustls 0.24-dev and includes a commit reusing rustls `PacketKey` for Retry integrity. It is a prerequisite for #2671 (staged ClientHello acceptor), still open, with the author noting the retry cleanup depends on the 0.24 QUIC API shape.

## What #2701 changes

- Pins rustls git `main` at `35a8f439` (0.24.0-dev.2) in `Cargo.lock`, with the new split provider crates (`rustls` core, `rustls-ring`, `rustls-aws-lc-rs`) and a forked `rustls-platform-verifier`.
- Retry tag: removes the direct `ring`/`aws-lc-rs` `aead` calls from `quinn-proto/src/crypto/rustls.rs`; `retry_key_for_version()` now builds the key via `initial_suite.quic.packet_key(AeadKey::from(key), Iv::from(nonce))` and seals/opens with packet number 0 (so the fixed nonce is used verbatim and the pseudo-packet is the AAD — a semantically exact match for RFC 9001 §5.8).
- It does **not** add a provider-agnostic feature: `rustls-ring`/`rustls-aws-lc-rs` still each enable a direct `ring`/`aws-lc-rs` dependency, and `crypto/ring_like.rs` (HMAC reset key, HKDF token key, AES-256-GCM token AEAD) plus the `EndpointConfig::default()` / `ServerConfig::with_crypto()` defaults still use them.

## Spike results

| Test | Result |
|---|---|
| `cargo test -p quinn-proto --lib retry_integrity` (branch as-is, ring provider) | **Pass** |
| Same, `--no-default-features --features rustls-aws-lc-rs,tracing-log,bloom` (aws-lc provider) | **Pass** |
| `cargo test -p quinn-proto --lib`, `cargo test -p quinn --lib --tests` (branch as-is) | **Pass** (352 + 36 tests) |
| Same branch after `cargo update` to rustls `main` HEAD (`c6eba8c5`, 0.24.0-dev.3) | **Fail**: 6× `E0061` — rustls added a `quic::Space` argument to `read_hs`/`process` after the branch's pinned snapshot |
| Spike-only `rustls-no-provider = ["dep:rustls"]` feature added to quinn-proto (4 files, +9/−5, gates widened so `crypto::rustls` compiles without ring/aws-lc) | **Pass**: `cargo check -p quinn-proto --no-default-features --features rustls-no-provider`; `cargo tree -e normal` shows quinn-proto depends only on rustls core — no `ring`/`aws-lc-rs`/`openssl` |
| End-to-end app on the no-provider build (provider supplied by the app; forced-Retry handshake; bi-directional stream echo), with `rustls-ring`'s provider | **Pass** |
| Same app, only the provider swapped to `rustls-aws-lc-rs`'s | **Pass** (identical output) |

End-to-end details worth recording:

- The Retry tag produced through the provider's `PacketKey` matches the RFC 9001 Appendix A.4 test vector exactly (`04a265ba2eff4d829058fb3f0f2496ba`), and a forced `Incoming::retry()` handshake completes — so both `retry_tag` (server) and `is_valid_retry` (client) work provider-agnostically.
- To run with no direct provider in quinn-proto, the app had to supply the two remaining non-TLS keys itself (~60 lines, using only the provider's public rustls API): an `HmacKey` built from the AES-128 suite's `hkdf_provider.hmac_sign` for the endpoint reset key, and a `HandshakeTokenKey` built from HKDF-expand plus the AES-256 suite's `quic::PacketKey` for validation/retry tokens. `configured_provider()` also has no meaning in this mode (rustls 0.24 removed the process-wide default provider; builders take an explicit `Arc<CryptoProvider>`), so convenience constructors (`with_single_cert`, `with_root_certificates`, `EndpointConfig::default`) are unavailable until quinn grows provider-taking variants — `ctz`'s WIP branch already prototyped an `EndpointConfig`-from-provider for this.
- No released third-party provider targets rustls 0.24-dev yet (`rustls-openssl` 0.4.x is 0.23-only), so the cross-provider check used rustls's own two split provider crates as stand-ins.

## Implications for this workspace

- The original plan stands for the current tree: quinn 0.11.12 + rustls 0.23.46 + `rustls-openssl`, keeping `ring` as the small static remnant in quinn-proto. Nothing upstream changes that today.
- The provider-agnostic end state is real and maintainer-endorsed, but gated on a chain that has not landed: rustls 0.24 release → quinn release consuming it (#2701 or a successor, rebased onto final 0.24) → a `rustls-openssl` (or equivalent) release against rustls 0.24 → then the quinn-proto feature-gate and token/reset-key port sketched above. Don't block the OpenSSL migration on it.
- Even after #2701, watch the token/reset keys: in that branch they remain `ring`-backed, so the "one token-AES remnant" caveat above shrinks to HMAC/HKDF/token plumbing rather than disappearing, unless a follow-up ports them to the provider as in the spike (demonstrated feasible with existing 0.24 APIs).

---

# Decision: drop tentative-only algorithms, unify on aws-lc (supersedes the recommendation above)

> Decided after reconsidering the OpenSSL migration above. Migrating to system OpenSSL is a larger leap than this fork needs: it bets on the young `rustls-openssl` provider, accepts distro-dependent runtime behaviour, and solves a problem — "no rebuild for crypto CVE fixes" — that matters less when we ship and rebuild the binary ourselves. Instead: keep TLS exactly as it is (rustls + the aws-lc provider), shrink WebCrypto to what Web APIs actually require, and implement all of that on aws-lc. The accepted cost is the one the OpenSSL plan was trying to avoid: aws-lc stays statically linked, so a crypto CVE still means bump, rebuild, re-ship — which makes prompt aws-lc updates a release-process obligation.

## The boundary rule

A registered algorithm is kept **iff it is required by the WebCrypto spec, as evidenced by non-tentative WPT coverage**. Anything whose WPT coverage exists only as `*.tentative.*` files is dropped. This is a mechanical test, not a per-algorithm judgement call, and it is what makes the cut defensible: no major browser implements the tentative set (browser WPT pass rates for webcrypto-modern-algos are near zero, and several of its algorithms are supported by none of Chrome/Firefox/Safari/Edge), so interoperable web content cannot depend on it.

Kept: SHA-1/256/384/512, RSASSA-PKCS1-v1_5, RSA-PSS, RSA-OAEP, ECDSA, ECDH (P-256/384/521), AES-CTR/CBC/GCM/KW, HMAC, HKDF, PBKDF2, and Ed25519/X25519. Ed25519/X25519 are **not** modern-algos: they entered via the Secure Curves work, are merged into the WebCrypto spec, have non-tentative WPT (`successes_Ed25519`, `successes_X25519`), and ship in browsers.

Dropped — exactly the webcrypto-modern-algos proposal list, as implemented in `ext/crypto/algorithm.rs`:

| Proposal item | Registry names dropped |
|---|---|
| ML-KEM [FIPS-203] | `ML-KEM-512/768/1024`, plus the `encapsulateKey`/`encapsulateBits`/`decapsulateKey`/`decapsulateBits` operations that exist only for it |
| ML-DSA [FIPS-204] | `ML-DSA-44/65/87` |
| SLH-DSA [FIPS-205] | All twelve `SLH-DSA-SHA2/SHAKE-*` variants |
| AES-OCB [RFC7253] | `AES-OCB` |
| ChaCha20-Poly1305 [RFC8439] | `ChaCha20-Poly1305` |
| SHA3 [FIPS-202] | `SHA3-256/384/512` digest |
| cSHAKE / KMAC [SP800-185] | `cSHAKE128/256`, `KMAC128/256` |
| TurboSHAKE / KT [RFC9861] | `TurboSHAKE128/256`, `KT128/256` (incl. the `KangarooTwelve` alias) |
| Argon2 [RFC9106] | `Argon2i/d/id` |

Notes:

- *Hybrid KEMs* are on the proposal list but were never implemented here (no hybrid KEM is exposed to JS; `X25519MLKEM768` exists only inside rustls for TLS, which is untouched). Nothing to drop.
- `X448` is **not** modern-algos (it comes from the older Secure Curves draft), but it fails the same boundary test — tentative-only WPT, no browser support — so it is dropped as a separate, smaller decision. This is what allows deleting `libs/crypto` (`deno_crypto_provider`), whose only external consumer is `ext/crypto/x448.rs`.
- `getPublicKey` goes with the dropped set. `SubtleCrypto.supports()` is retained as a pure registry lookup over the surviving algorithms (no crypto exposure; it is how scripts feature-detect this removal).
- This is a breaking change: scripts using a dropped name get `NotSupportedError`. It must be called out in release notes, not ride along silently inside the provider migration.

## Goal

**No RustCrypto implementation dependencies in the final code, and one crypto provider: aws-lc** (via `aws-lc-rs`, plus `aws-lc-sys` where the safe API has gaps — see the settled stage-2 decisions below). That covers the implementation crates (`aes`, `aes-gcm`, `aes-kw`, `cbc`, `ctr`, `rsa`, `p256/p384/p521`, `ecdsa`, `elliptic-curve`, `sha1/sha2/sha3`, `hmac`, …): all cryptographic operations and key validation move onto aws-lc's EVP-backed implementations. One formats exception is retained (settled after stage 2, below): the `der` crate, depended on directly (not via `rsa`/`elliptic-curve` re-exports), used only to encode/decode ASN.1 structures (SPKI, PKCS#8, PKCS#1, ECDSA-Sig-Value) where aws-lc exposes opaque DER bytes but no component accessor. `der` performs no cryptographic operation, so it does not compromise the single-crypto-path goal; in return we avoid hand-writing DER parsing of untrusted key/signature input. The small fixed wrappers still needed (e.g. SPKI prefixes for raw Ed25519/X25519 public keys) are expressed as `der` structures in `ext/crypto`, not hand-rolled byte parsing. Also removed: the non-RustCrypto pure-Rust implementations that the dropped algorithms were keeping alive (`fips203`, `fips205`, `argon2`, `ocb3`, `tiny-keccak`, `curve25519-dalek`, `x25519-dalek`, `ed448-goldilocks`).

## Plan

Order matters: **shrink first, then port.** Deleting the tentative algorithms while the current implementations still exist halves the surface the provider port has to cover.

1. **Drop the tentative-only algorithms.** Remove their entries from the registry in `ext/crypto/algorithm.rs`, the associated WebIDL dictionaries/JS in `ext/crypto/00_crypto.js` (rebuild the snapshot), and the implementation files/branches (`mldsa.rs`, `mlkem.rs`, `slhdsa.rs`, `x448.rs`, the XOF paths in `digest.rs`, the OCB and ChaCha branches in `encrypt.rs`/`decrypt.rs`, the Argon2 path in `subtle_derive_bits.rs`, KMAC handling throughout). Delete `libs/crypto` with X448. Crates that should leave `ext/crypto/Cargo.toml` in this step alone: `fips203`, `fips205`, `argon2`, `ocb3`, `tiny-keccak`, `sha3`, and `deno_crypto_provider`; also drop the `unstable` feature from the `aws-lc-rs` dependency if nothing surviving needs it.
2. **Spike the awkward corners of the surviving surface against aws-lc-rs 1.18.x** (same discipline as the spikes above; verified available already: AES-CBC/CTR via `cipher::OperatingMode`, AES-GCM incl. 192-bit, AES-KW via `key_wrap`, RSA keygen/PSS/PKCS1/OAEP, SHA3-free digests, X25519). The spike must answer: AES-GCM with non-12-byte IVs and non-default tag lengths, AES-CTR with arbitrary counter length/increment, RSA import/export across PKCS#1/PKCS#8/SEC1 and JWK, ECDSA raw↔DER signature conversion, EC/OKP JWK import/export — with no RustCrypto implementation crate (the `der` formats crate is allowed, per the settled decisions below).
3. **Port the remaining WebCrypto to `aws-lc-rs`**, algorithm family by algorithm family (digests/HMAC/HKDF/PBKDF2 → AES modes/KW → RSA → ECDSA/ECDH → Ed25519/X25519), running the harness WebCrypto unit tests and the WebCryptoAPI WPT suite after each family. Delete each RustCrypto implementation crate from `ext/crypto/Cargo.toml` as its last use goes (`der` stays, as the sole formats exception).
4. **Sweep the stragglers outside `ext/crypto`:** `sha2` in `ext/net/quic.rs` (cert fingerprints) and `cli/remote.rs` (module-cache hashes) → `aws_lc_rs::digest`. Then remove the now-unused RustCrypto entries from the workspace `Cargo.toml`. (TLS/QUIC otherwise untouched; `ring` arriving transitively via quinn-proto is upstream's dependency, not ours — see the 0.24 note above.)
5. **Test bookkeeping.** Trim `tests/smoke/crypto_keys.ts` to the surviving registry. Upstream test files are not edited (per CLAUDE.md): record the resulting failures in `tests/harness/expectations/unit.json` (`webcrypto_test.ts`, `webcrypto_mldsa_test.ts`) and flip the tentative entries in `tests/wpt/runner/expectations/WebCryptoAPI.json`, each with the reason "webcrypto-modern-algos (tentative-only) not implemented". Expect `ext/crypto` to become a higher-conflict area in future upstream merges; this fork already accepts that pattern for other removed features.

## Done when

- `ext/crypto/Cargo.toml` depends on no RustCrypto implementation crate, and neither does any other first-party crate; `cargo tree -p deno_crypto` shows `aws-lc-rs`/`aws-lc-sys` as the only crypto implementation, with `der` as the sole retained formats crate (ASN.1 encode/decode only, depended on directly rather than through `rsa`/`elliptic-curve`).
- The dropped algorithm names return `NotSupportedError` from every operation, and `crypto.subtle.supports()` reflects exactly the surviving registry.
- Smoke, harness (with the new expectations), and WebCryptoAPI WPT suites pass; TLS/QUIC/fetch behaviour is unchanged.

---

# Update: stage 2 spike (aws-lc-rs awkward corners)

> Stage 2 of the plan above, executed with the same discipline as the earlier spikes: throwaway code in `/tmp/aws-lc-spike` (21 tests, all passing), nothing implemented in the tree. The spike depends only on `aws-lc-rs` + `aws-lc-sys` (`cargo tree` shows no RustCrypto implementation or formats/traits crate). Expected values came from an independent oracle — python `cryptography` (system OpenSSL) via `gen_fixtures.py` in the spike, which also embeds the NIST SP 800-38A CTR vector, a CAVP ECDSA vector, and the RFC 7748 X25519 key. Versions: the plan says "aws-lc-rs 1.18.x", but the workspace requirement `aws-lc-rs = "1.18.2"` resolves in `Cargo.lock` to **1.19.0 / aws-lc-sys 0.47.0**, so the spike pinned those — that is what stage 3 will actually build against.

## Answers

| Question | Answer |
|---|---|
| AES-GCM, non-12-byte IVs | **Not via the safe `aead` API**: nonces are fixed at 12 bytes (`Nonce::try_assume_unique_for_key` rejects 16 bytes), and the `From<&[u8; 16]>` impl silently truncates to the first 12 bytes, which is *not* GCM with a 16-byte IV — a trap. Via `aws-lc-sys` `EVP_CIPHER` (SET_IVLEN): IV lengths 8/12/16/32 all match the oracle for AES-128/192/256. Only 12/16 are reachable today (the JS layer rejects other IV lengths), but the sys route is not the limiting factor if that ever changes. |
| AES-GCM, non-default tag lengths | Encrypt could truncate the safe API's 128-bit tag (as today), but **decrypt of a truncated tag fails through the safe API** even at a 12-byte IV (verified with a correct 64-bit tag) — this is also a live bug: `ext/crypto/decrypt.rs` rejects `tagLength != 128` outright. The sys EVP route (GET/SET_TAG) handles every WebCrypto tag length (32/64/96/104/112/120/128 bits) for both directions, oracle-exact, tamper-rejecting, including empty plaintext. Recommend stage 3 route GCM encrypt *and* decrypt through one small sys EVP helper (~110 lines with RAII) rather than mixing safe-encrypt/truncate with sys-decrypt. |
| AES-CTR, arbitrary counter length | **Safe API only, hand-rolled counter.** `cipher`'s CTR increments the full 128-bit block and takes no width. Forming the counter blocks in Rust (low `length` bits increment, high bits fixed), encrypting them in one AES-ECB call (`EncryptingKey::ecb`), and XORing matches the oracle for lengths 8/13/32/100/128 and all key sizes, including partial final blocks and empty input (~50 lines). The counter **wraps** modulo 2^length: the length-32 oracle fixture (starting at `…fffffffe`) and upstream unit test `testAesCtrEncryptDecrypt` require wrapping through zero without changing the high bits. This is distinct from exhausting a full counter period: inputs requiring more than 2^length blocks must reject to prevent keystream reuse. |
| RSA import/export (PKCS#1/PKCS#8/JWK) | Safe API covers most of it, byte-identical to the oracle: `KeyPair::from_pkcs8`, `KeyPair::from_der` (PKCS#1 private), PKCS#8-v1 export via `AsDer`, `PublicKey::from_der` accepting PKCS#1 *or* SPKI, PKCS#1 public export via `AsRef`, SPKI via `AsDer<PublicKeyX509Der>`. JWK import is fully safe: `PublicKeyComponents{n,e}` (→ SPKI, verify) and `KeyPair::from_components` (validates all eight components; a corrupted prime is rejected at construction). **JWK private export is the gap**: no safe API returns d/p/q/dP/dQ/qInv. Two routes both proven byte-exact — (a) `aws-lc-sys`: `EVP_parse_private_key` + `EVP_PKEY_get1_RSA` + `RSA_get0_*` + `BN_bn2bin`; (b) a hand-rolled DER reader over the PKCS#1 integers (~30 lines, safe Rust). Prefer (b) while stage 3's keys remain DER bytes: it reuses the DER reader ECDSA already needs and adds no unsafe. (SEC1 turned out to be an EC format, not RSA — see EC below.) |
| RSA size limits (adjacent, found while spiking) | `rsa::KeyPair` validates **2048–8192 bits**: a 1024-bit PKCS#8 private key imports fine today through the `rsa` crate but is rejected by the safe API (the public-key type is not gated the same way, and the sys route parses the 1024-bit key fine). Stage 3 must decide: accept the regression, or route RSA private-key parsing around `KeyPair`. Similarly, keygen: `KeyPair::generate` offers only 2048/3072/4096/8192 with no exponent choice, while WebCrypto takes any `modulusLength`/`publicExponent` (today's code allowlists 3 and 65537). Proven workaround: `aws-lc-sys` EVP keygen (`EVP_PKEY_CTX_set_rsa_keygen_bits`/`_set_rsa_keygen_pubexp` + CBB marshal) produced a working 1024-bit/e=3 PKCS#8 key and a 2048-bit/e=65537 key. |
| ECDSA raw↔DER | The conversion itself is ~40 lines of hand-rolled DER (INTEGER sign prefix, left-padding, P-521 long-form SEQUENCE length over 127 bytes, rejection of over-wide INTEGERs), round-tripping a CAVP vector exactly. **But conversion alone is insufficient**: each safe signing algorithm is tied to one digest and signing constants exist only for the natural pairings (P-256/SHA-256, P-384/SHA-384, P-521/*), while WebCrypto allows any hash with any curve. Proven route for the cross pairings: `aws-lc-sys` `EVP_DigestSign`/`EVP_DigestVerify` (DER out/in, any `EVP_sha*`) plus the hand conversion. Oracle signatures for P-384/SHA-1 and P-256/SHA-512 convert and verify; EVP-signed P-256/SHA-512 and P-521/SHA-1 signatures verify through the *safe* ASN.1 verifiers after raw→DER conversion. Recommend stage 3 do ECDSA sign/verify uniformly through EVP + conversion rather than safe-for-natural/sys-for-cross. |
| EC import/export + JWK | All safe, oracle-byte-identical: `EcdsaKeyPair::from_pkcs8`/`to_pkcs8v1`, SEC1 via `from_private_key_der` (accepts SEC1 and PKCS#8) and `private_key().as_der()`, scalar via `private_key().as_be_bytes()`, point via `public_key().as_ref()`, SPKI via `AsDer`. JWK private import: `from_private_key_and_public_key(d, point)` checks consistency (a wrong point is rejected); if a JWK's x/y must be derived instead, `agreement::PrivateKey::from_private_key(d).compute_public_key()` produces the point (also the ECDH path: `agree` matched the oracle shared secret, off-curve points rejected). Hand-rolled SPKI wrap/unwrap is byte-identical for all three curves, for the public-only case. P-521 keygen works through `EcdsaKeyPair::generate`, so the current `p521`-crate special case in `generate_key.rs` can go. |
| OKP (Ed25519/X25519) JWK + formats | All covered. Ed25519: `from_seed_unchecked`, `from_pkcs8`, `seed()` (via `AsBigEndian`), `to_pkcs8v1` byte-identical to the oracle, deterministic signature byte-identical. X25519: `agreement::PrivateKey::from_private_key` → `compute_public_key` matches RFC 7748; `agree` matches the oracle. JWK x/d are just the raw public/seed bytes. Hand-rolled OKP SPKI and PKCS#8 wrappers (fixed OID prefixes) are byte-identical to OpenSSL's. Notable: **`agree` with an all-zero (low-order) peer public key returns an error from AWS-LC itself**, so the manual Montgomery-identity check in `x25519.rs` (the `curve25519-dalek` use) is unnecessary on this backend. |

## Ad-hoc decisions made in this spike

Recorded here because stage 3 inherits their consequences:

1. **Spike-only, in `/tmp`** (as with the OpenSSL/quinn spikes); the only in-tree change is this section. No production code was touched.
2. **Version pinned to the lockfile (1.19.0), not the plan's "1.18.x"** — see the note above. If stage 3 starts after another `cargo update`, re-check the API corners (especially `aead` nonce/tag rigidity) rather than assuming.
3. **Scope readings**: "non-12-byte IV" means the 16-byte IV the JS layer currently admits (8/32-byte IVs were tested opportunistically through the sys route); "arbitrary counter length" means 1–128; "SEC1" was read as the EC private-key format (RSA has none in WebCrypto).
4. **CTR semantics changed mid-spike**: rejecting a wrap through zero → allowing it, on the oracle fixture's evidence and the existing upstream unit test. The spike initially conflated this legal wrap with full-period exhaustion. Both encrypt and decrypt must still reject input requiring more than 2^length blocks.
5. **Probes beyond the listed bullets** (each is a corner stage 3 hits immediately, so they were answered now rather than discovered mid-port): RSA arbitrary-size/exponent keygen, the 2048-bit floor of `rsa::KeyPair`, X25519 low-order rejection, P-521 ECDSA keygen, empty-input behaviour for GCM/CTR.
6. **Route preferences stated above are spike recommendations, not yet decisions**: uniform sys-EVP for AES-GCM and for ECDSA sign/verify, hand-rolled DER for RSA JWK private export (sys extraction also proven as fallback). The new unsafe surface is the EVP helpers; the spike prototypes them with RAII wrappers (`EVP_CIPHER_CTX` guard, explicit `EVP_PKEY`/`RSA` frees), and stage 3 should centralise an `EVP_PKEY` RAII type before growing more sys call sites.

## Verdict

**Stage 3 is unblocked.** Every awkward corner has at least one proven route with no RustCrypto crate involved; two corners (AES-GCM, ECDSA cross-hash) require `aws-lc-sys`, which the decision already sanctions ("plus `aws-lc-sys` where the safe API has gaps"), and the DER hand-rolling stays at a few fixed shapes. The two genuine stage-3 decision points are behavioural, not feasibility: whether to preserve sub-2048-bit RSA private-key import (sys route exists if yes), and accepting the small unsafe EVP surface as the price of truncated GCM tags and arbitrary ECDSA hash pairings.

> These decision points, and the "hand-rolled DER" / "spike recommendations, not yet decisions" wording above (§6 of the ad-hoc decisions), are **settled by the update below**, which supersedes them where they differ.

---

# Update: stage 2 decisions settled

> Decided after reviewing the stage-2 findings against the WebCrypto spec and WPT. This section records the decisions stage 3 must implement; it supersedes the route preferences in the stage-2 "Ad-hoc decisions" (§6) and "Verdict" above, and the "hand-rolled" / "no formats crates" wording in the Goal and Plan. No production code was touched.

## 1. Formats: keep the `der` crate, do not hand-write DER parsing

- **Decision:** retain the RustCrypto `der` crate as a direct dependency of `ext/crypto`. All other RustCrypto implementation/traits crates still go (see Goal). The formats structures currently reached through `rsa::pkcs1`, `elliptic_curve::pkcs8`, `spki`, etc. are re-expressed as `der`-derived structures local to `ext/crypto` (SPKI, PKCS#8, PKCS#1, SEC1 where needed, and the two-INTEGER ECDSA-Sig-Value), or — for most import/export — simply delegated to aws-lc, which parses and serialises these formats internally (stage 2 verified byte-identical results).
- **Rationale:** the goal is one *crypto* path, not zero RustCrypto-authored code. `der` implements no cryptographic operation (no signing, encryption, key generation, agreement, or bignum arithmetic on secrets); it only encodes/decodes ASN.1. That is the same implementations-vs-bindings distinction drawn for OpenSSL at the top of this document. Hand-writing a DER reader would instead add new in-tree parsing of attacker-controlled input (imported keys, verified signatures) and have to re-derive the cases `der` already handles: length overflow and long-form lengths (P-521), INTEGER sign-prefix/padding and rejection of over-wide integers, and trailing-data checks.
- **Boundary for stage 3:** `der` may only encode/decode wire structures. Cryptographic validity is aws-lc's decision: a key or signature that `der` can parse is still imported/verified through aws-lc before use. RSA JWK private export (the stage-2 gap: no safe API returns d/p/q/dP/dQ/qInv) reads the eight PKCS#1 integers through a `der` structure over the key's DER bytes — not through `aws-lc-sys` `RSA_get0_*`/`BN_bn2bin`, and not through a hand-rolled reader. Likewise ECDSA raw↔DER is a `der` ECDSA-Sig-Value transcode, and the OKP/EC SPKI and PKCS#8 wrappers are `der` structures rather than hand-assembled prefixes.

## 2. Sys-only parameter ranges: keep them all, use `aws-lc-sys`

The stage-2 corners that the safe `aws-lc-rs` API cannot express were checked against the rule used for modern-algos ("keep iff required by the spec, as evidenced by non-tentative WPT"). Unlike the tentative algorithms, each of these is inside a kept algorithm, is required by the spec, is positively tested by non-tentative WPT, and is implemented by browsers — so dropping them would carve holes in kept algorithms rather than remove unsupported ones. **Decision: keep all of them; the `aws-lc-sys` routes proven in the spike are adopted.**

| Item | Settled route | Why it must be kept |
|---|---|---|
| AES-GCM, non-default tag lengths (32/64/96/104/112/120/128 bits) | Uniform `aws-lc-sys` EVP cipher helper for encrypt **and** decrypt (GET/SET_TAG), as the spike recommended — not safe-encrypt/truncate | `aes_gcm_vectors.js` tests every tag length for passing encrypt and decrypt. The current `tagLength != 128` decrypt rejection is a live bug with corresponding WPT expected failures, which stage 3 must remove as they start passing |
| AES-GCM, non-12-byte IVs | Same EVP helper (SET_IVLEN); IV length is no longer limited to 12/16 bytes (sys route proven for 8/12/16/32) | Non-tentative `aes_gcm_256_iv` WPT tests a 32-byte IV; its current expected failures must likewise be retired |
| ECDSA, any curve × any hash (P-256/384/521 × SHA-1/256/384/512) | Uniform `aws-lc-sys` `EVP_DigestSign`/`EVP_DigestVerify` for all pairings (not safe-for-natural/sys-for-cross), with the raw↔DER transcode via `der` (see §1) | `ecdsa_vectors.js` tests all 12 curve/hash combinations; the spec places no pairing restriction. This also fixes the current P-384/SHA-1 WPT expected failures |
| RSA private-key import below 2048 bits (e.g. 1024-bit) | Route RSA private-key parsing/operations around the safe `KeyPair` 2048-bit floor via `aws-lc-sys` `EVP_PKEY` | `rsa_importKey` WPT positively imports 1024-bit keys (spki/pkcs8/jwk, incl. export round-trips) for all three RSA algorithms; no spec minimum exists |
| RSA key generation beyond safe-API sizes/exponents (provider-supported `modulusLength`, `publicExponent` 3 or 65537) | `aws-lc-sys` EVP keygen (`EVP_PKEY_CTX_set_rsa_keygen_bits`/`_set_rsa_keygen_pubexp` + CBB marshal), as proven in the spike | Keeps sizes outside the safe API's fixed list, but not arbitrary sizes: AWS-LC rounds down to multiples of 128. Reject other sizes with `OperationError` rather than silently return a weaker key; see the review update below |

## 3. Accepted cost: a bounded unsafe EVP surface

Keeping §2 means accepting the small `aws-lc-sys` surface the spike flagged — this is now decided, not open. To keep it bounded, stage 3 must:

- Centralise RAII wrappers first (`EVP_PKEY`, `EVP_CIPHER_CTX`, `EVP_MD_CTX`/sign-verify context) before growing sys call sites; no ad-hoc raw-pointer handling per algorithm family.
- Confine sys use to the three helpers above: AES-GCM EVP cipher, ECDSA `EVP_DigestSign`/`Verify`, and RSA `EVP_PKEY` parse/keygen. Everything else stays on the safe `aws-lc-rs` API (including AES-CTR's hand-rolled counter over safe ECB, which needs no sys).
- The `der` decision (§1) is what keeps this list short: RSA JWK export and ECDSA signature transcoding consume DER bytes through safe Rust instead of adding `RSA`/`BN`/`ECDSA_SIG` sys extractions.

---

# Update: stage 3 implemented

> The remaining WebCrypto surface is now implemented on aws-lc. `ext/crypto/Cargo.toml` depends on no RustCrypto implementation crate: `cargo tree -p deno_crypto` shows `aws-lc-rs`/`aws-lc-sys` as the only crypto implementation, with the RustCrypto *format* crates `der` (plus its `const-oid` OID type), `spki`, `pkcs8` and `pkcs1` retained. The format crates only encode/decode ASN.1 structures — they live in the `RustCrypto/formats` repository, perform no primitive operation, and their crypto-adjacent features (`spki/fingerprint`, `pkcs8/encryption`) are not enabled — so they are not part of what this stage removed. Two details beyond the settled decisions above:

- The unsafe sys surface is centralised in `ext/crypto/evp.rs` (RAII `EvpPkey`/`EvpMdCtx`/`EvpPkeyCtx`/`EvpCipherCtx`, confined to the AES-GCM cipher, ECDSA digest-sign/verify, and RSA parse/keygen — RSA sign/verify/OAEP also run on the parsed `EVP_PKEY`, since keys below the safe API's 2048-bit floor cannot be operated on through it) and in `ext/crypto/key_wrap.rs` (`AES_set_encrypt_key`/`AES_set_decrypt_key` plus the FIPS module's `AES_wrap_key`/`AES_unwrap_key`, with the expanded schedule owned by an RAII wrapper and cleansed on drop). ASN.1 lives in `ext/crypto/formats.rs`. AES-CTR remains the hand-rolled counter over safe ECB, wrapping modulo 2^length for every length 1–128 while rejecting inputs spanning more than one complete counter period: aws-lc only exposes full 128-bit CTR increments (`EVP_aes_*_ctr`, `AES_ctr128_encrypt`), so a truncated counter cannot be delegated. The workspace `aws-lc-sys` requirement was aligned to 0.47.0 so the direct and `aws-lc-rs`-transitive dependencies resolve to one sys crate (1.19.0/0.47.0, as spiked).
- AES-KW uses aws-lc's RFC 3394 implementation rather than a local round loop. The safe `aws_lc_rs::key_wrap` API only offers AES-128 and AES-256 key encryption keys, while WebCrypto also requires AES-192; `AES_wrap_key`/`AES_unwrap_key` take an `AES_KEY` schedule, so all three sizes work uniformly. This also hands the length rules and the IV integrity check to aws-lc: plaintext below 16 bytes is rejected (RFC 3394 requires n >= 2, and browsers reject it) and the IV comparison is constant time.
- EC JWK private import now validates through `EcdsaKeyPair::from_private_key_and_public_key`, so a `d`/`x`/`y` mismatch (the WPT "Bad key length" cases) is rejected instead of silently deriving the public key from `d` alone.

Minor judgement calls made during the port (each isolated enough to reverse without disturbing the rest):

- An empty AES-GCM IV returns `OperationError` at the subtle layer, rather than being passed down to the EVP helper to fail there.
- RSA/ECDSA key-parse and sign failures map to the existing `InvalidKeyFormat` error instead of the removed `rsa`/`p256` error variants; a truncated RSA signature now returns `false` from EVP verify rather than throwing, which is the spec behaviour.
- AES-KW length failures map to `OperationError` (`EncryptionError`/`DecryptionError`) because that is what aws-lc reports and what the spec requires, replacing the previous `TypeError`; the now-unused `CryptoError::DataInvalidSize` variant was removed.
- OKP PKCS#8 export builds the inner `CurvePrivateKey` OCTET STRING properly instead of reproducing the legacy hack of writing a wrong inner length byte and patching byte 15 afterwards; the output bytes are identical for 32-byte keys.

Revision after review:

- AES-KW no longer hand-writes RFC 3394. `ext/crypto/key_wrap.rs` wraps the FIPS module's `AES_wrap_key`/`AES_unwrap_key` (the safe `key_wrap` API cannot do AES-192) and cleanses the `AES_KEY` schedule on drop. The two behaviour changes that follow are both spec-aligned: 8-byte plaintext is rejected with `OperationError` instead of being wrapped, and short/tampered wrapped keys report `OperationError` instead of a `TypeError` from the local length check.
- The format layer composes `spki`, `pkcs8` and `pkcs1` instead of re-declaring their structures. `formats.rs` is now OID constants, the SPKI/PKCS#8 encode/parse adapters, and the ECDSA-Sig-Value transcode (`ecdsa` crate's signature type lives in a signature implementation crate, so it stays local). The PKCS#8 v1 narrowing is gone: `pkcs8` 0.10 parses OneAsymmetricKey v2 public keys and skips unknown extension fields such as attributes, and `shared.rs::rsa_public_key_from_private` uses `pkcs1::RsaPrivateKey::public_key()`.
- This supersedes §3's "confine sys use to the three helpers" bullet for AES-KW only; the sys surface is still centralised (now over two modules) and AES-CTR stays on the safe API.

Retired WPT expected failures: all of `aes_gcm` and `aes_gcm_256_iv` (577 subtests each, both scopes), the P-384/SHA-1 entries in `sign_verify/ecdsa`, and the EC JWK "Bad key length" entries in `ec_importKey_failures_*` now pass. The upstream unit test `testAesGcmTagLength` — which asserts the old truncated-tag decrypt rejection, i.e. the bug fixed here — now fails by design; it and the stage-1 dropped-algorithm failures are recorded in stage 5's test bookkeeping, not edited. Stages 4 (stragglers outside `ext/crypto`) and 5 remain.

---

# Update: stage 4 implemented

> The two hashing stragglers outside `ext/crypto` now go through aws-lc, and the workspace no longer declares any of the RustCrypto crates the earlier stages stopped using. Behaviour is unchanged, so this stage needed no new tests: the existing smoke test `tests/smoke/module_cache.ts` asserts that cache entry names and record hashes equal JS-computed SHA-256 of the URL and body, and the `deno_net` unit test `fingerprint_certificate_must_be_currently_valid` exercises the WebTransport fingerprint path.

- `ext/net/quic.rs` (`ServerFingerprints::verify_server_cert`, plus its test) uses `aws_lc_rs::digest::digest(&digest::SHA256, ..)` instead of `sha2::Sha256::digest`; `ext/net/Cargo.toml` swaps the `sha2` dependency for `aws-lc-rs`.
- `cli/remote.rs`'s `sha256_hex` — the cache file name and the body integrity hash of a cache record — is likewise on `aws_lc_rs::digest`, and `cli/Cargo.toml` swaps the dependency. `aws_lc_rs::digest::Digest` has no `LowerHex` impl, so the helper encodes the digest with a two-nibble lookup table; the 64 lowercase hex characters are byte-identical to the previous `format!("{:x}", ..)`, so caches written by earlier builds remain valid reads.
- Workspace `Cargo.toml`: dropped the 26 RustCrypto/implementation entries nothing declared any more — `aes`, `aes-gcm`, `aes-kw`, `argon2`, `cbc`, `const-oid`, `ctr`, `curve25519-dalek`, `ecdsa`, `ed448-goldilocks`, `elliptic-curve`, `fips203`, `fips205`, `hmac`, `ocb3`, `p256`, `p384`, `p521`, `rsa`, `sha1`, `sha2`, `sha3`, `signature`, `subtle`, `tiny-keccak`, `x25519-dalek` — and kept the format crates `der`, `pkcs1`, `pkcs8`, `spki` (now under a comment saying they perform no cryptographic operation).
- The three Cargo profile overrides for crates no longer in the tree are intentionally retained: `[profile.dev.package.sha2]` and both `num-bigint-dig` entries (`num-bigint-dig` only ever arrived via `rsa`). Cargo's unmatched-profile warnings for these entries are expected.
- Lockfile effect beyond the dependency edges: `sha1`, still present transitively (via `fastwebsockets` and `swc_ecma_transforms_react`, i.e. third-party), loses its `oid` feature because the workspace declaration that enabled it is gone; `const-oid` now arrives only through `der`. `subtle` likewise stays as a `rustls` dependency. Neither is a first-party dependency.

Verification: `cargo check -p de-runtime`, `cargo check -p deno_net --tests`, `cargo clippy -p de-runtime -p deno_net --all-targets`, `cargo fmt --all --check` clean; `cargo test -p deno_net --lib` (57 pass) and `cargo test -p de-runtime` (18 pass); `tests/smoke/run.sh` 143 pass, 0 fail, including the module-cache and remote-import cases. `cargo tree -e normal --workspace` now shows `aws-lc-rs`/`aws-lc-sys` as the only crypto implementation, with `der`/`pkcs1`/`pkcs8`/`spki` (and their `const-oid`) as the only format crates.

Stage 5 (test bookkeeping: trimming `tests/smoke/crypto_keys.ts`, the `tests/harness/expectations/unit.json` WebCrypto entries and the WPT `WebCryptoAPI.json` flips) remains.
---

# Update: stage 5 implemented

> Test bookkeeping for the stages above. No runtime code was touched; the upstream unit and WPT test files are unchanged (per CLAUDE.md), only the fork's own smoke test and the expectation files.

## Smoke test

`tests/smoke/crypto_keys.ts` needed no trimming: stage 1 already rewrote it (commit `cc96a75ca4`) so that the dropped names are asserted to reject with `NotSupportedError`, `SubtleCrypto.supports()` is checked against exactly the surviving registry, and the modern-algos-only methods (`getPublicKey`, `encapsulate*`, `decapsulate*`) are asserted to be absent. Stage 5 only re-ran it (143 smoke tests pass, including the stage-3 operation-coverage section for truncated GCM tags, non-12-byte IVs, AES-CTR counter widths, AES-KW with a 192-bit KEK, ECDSA cross-hash and sub-2048-bit RSA).

## Harness expectations

`tests/harness/expectations/unit.json` now lists 107 upstream unit tests that fail by design, each with a reason: 69 in `tests/unit/webcrypto_test.ts` and 38 in `tests/unit/webcrypto_mldsa_test.ts`. The ML-DSA file is listed test by test rather than skipped as a file because two of its tests still pass (`webcrypto ML-DSA rejects invalid key usages`, `webcrypto ML-DSA import raw-public rejects wrong length`), and the harness fails on a listed test that passes.

- 102 entries read `webcrypto-modern-algos (tentative-only) not implemented: <algorithm>`, naming the dropped registry item (ML-KEM, ML-DSA, SLH-DSA, AES-OCB, ChaCha20-Poly1305, SHA3, cSHAKE, TurboSHAKE, KT128, KMAC, Argon2), plus the `SubtleCrypto.supports()` / `getPublicKey` cases that went with the proposal.
- 4 entries are X448 (`x448ImportRawInvalidLength`, `x448JwkExportImportRoundtrip`, `x448DerivesCorrectPublicKey`, and `rawPublicAliasForExistingAsymmetricAlgorithms`, which covers the modern-algos `raw-public` alias for the remaining curves and fails only on its X448 case): "X448 not implemented (tentative-only Secure Curves, no browser support)", since X448 is not a modern-algos name but was dropped by the same boundary test.
- 1 entry is `testAesGcmTagLength`, whose reason is the stage-3 fix rather than the registry: it asserts the old rejection of a truncated AES-GCM tag on decrypt, which the spec allows (tagLength 32-128 bits) and WPT `aes_gcm` expects to succeed.

Where the observed error differs from the algorithm itself (WebIDL argument validation rejects a raw-seed import with `TypeError` before the algorithm lookup, or an unknown XOF name makes `digest()` reject with `NotSupportedError` instead of the expected `TypeError`), the reason says so. `--update-expectations` was used to derive the list, and every placeholder reason was replaced; a full `tests/harness/run.sh` run is green (88 files, 1829 passed, 128 expected failures — the 107 above plus 21 pre-existing — 0 unexpected failures, 0 unexpected passes). The tool also moved the file's `windows` section to the end of the JSON (its writer's key order); the content is unchanged.

## WPT expectations

`tests/wpt/runner/expectations/WebCryptoAPI.json` was regenerated with `tests/wpt/run.sh update -- WebCryptoAPI`. The diff is exactly the flipped tentative entries: 86 leaves (43 test files, each in its `.any` and `.any.worker` scope), all under `*.tentative.*`, none added or removed.

- 56 leaves are now `false` (every subtest fails): 54 of them were pass-expected (whole-file cases such as `digest/sha3`, `digest/cshake`, `digest/turboshake`, `digest/kangarootwelve`, `encap_decap/*`, `encrypt_decrypt/chacha20_poly1305`, `generateKey/successes_*`, the `*_importKey` files for AES-OCB/Argon2/ChaCha20-Poly1305/KMAC/ML-DSA/ML-KEM/X448 and `serialization/*` for those algorithms), plus `getPublicKey.tentative`, which had 2 expected failures and now fails outright.
- 24 leaves went from pass-expected to `expectedFailures` lists (the file still runs and some subtests pass), e.g. `cfrg_curves_{bits,keys}_curve448`, `encrypt_decrypt/aes_ocb`, `generateKey/failures_*`, `sign_verify/{kmac,mldsa}` and `supports-modern` (41 of 94).
- 6 leaves already had `expectedFailures` and grew them: `okp_importKey_failures_X448` (24 → 446 names, both scopes), `idlharness.tentative` (1 → 16, both scopes) and `supports.tentative` (1 → 8, both scopes, the 7 additions being `supports(getPublicKey, ...)`); every added name is `getPublicKey` / `encapsulate*` / `decapsulate*` or an X448 case.

The WPT expectation format has no per-entry reason field (`true`, `false`, `{"expectedFailures": [...]}`, `{"ignore": true}` only), so the "webcrypto-modern-algos (tentative-only) not implemented" reason is recorded here and in the harness entries above; the flip itself is what stops `run` from reporting the dropped algorithms as regressions. No non-tentative entry changed, so nothing else regressed or started passing unexpectedly. `tests/wpt/run.sh run --quiet -- WebCryptoAPI` is green (312 files, 0 failed).

## State of the plan

All five stages are done. The stage-1 "Done when" list now holds: `ext/crypto/Cargo.toml` (and every other first-party crate) declares no RustCrypto implementation crate, `cargo tree` shows aws-lc as the only crypto implementation with the format crates `der`/`pkcs1`/`pkcs8`/`spki` retained, the dropped names return `NotSupportedError` and `subtle.supports()` reflects the surviving registry, and the smoke, harness and WebCryptoAPI WPT suites pass — with TLS/QUIC/fetch untouched apart from the stage-4 hashing swap. The release-notes obligation from the decision section still stands: the dropped algorithm names are a breaking change and must be called out, not shipped silently.

---

# Update: format crates bumped to the 0.8 line

> Maintenance pass on the four retained RustCrypto format crates: `der` 0.7.10 → 0.8.3, `pkcs1` 0.7.5 → 0.8.0, `pkcs8` 0.10.2 → 0.11.0, `spki` 0.7.3 → 0.8.1 (transitively `const-oid` 0.9.6 → 0.10.3 and `der_derive` 0.7.3 → 0.8.0). No implementation crate came back with them: `cargo tree -p deno_crypto` still shows `aws-lc-rs`/`aws-lc-sys` as the only crypto implementation.

- The 0.8 line made the structures generic over their components (`SubjectPublicKeyInfo<Params, Key>`, `PrivateKeyInfo<Params, Key, PubKey>`, `RsaPrivateKey<U>`/`RsaPublicKey<U>`) and added `*Ref<'a>`/`*Owned` aliases; `OctetStringRef` lost its lifetime and is borrowed/decoded as `&OctetStringRef`. The migration in `ext/crypto` is type-level only: `formats::parse_pkcs8` returns `pkcs8::PrivateKeyInfoRef`, private-key contents are read with `as_bytes()` instead of being a `&[u8]` field, and the `pkcs1` `from_der` calls name the `*Ref` alias so the integer component (`UintRef`) is inferred.
- Encoding is unchanged byte for byte: the same structures still produce the SPKI/PKCS#8/PKCS#1/ECDSA-Sig-Value bytes, and `UintRef::new` strips leading zeroes exactly as in 0.7, so the ECDSA raw↔DER transcode keeps its canonical form. WPT's `serialization/*` and the JWK round-trips confirm it.
- Verified: `cargo test -p de-runtime` (18 pass), smoke 143 pass / 0 fail, harness 1829 passed + 128 expected failures + 0 unexpected, `tests/wpt/run.sh run -- WebCryptoAPI` 312 files / 0 failed; `cargo fmt --all --check`, `cargo clippy -p deno_crypto --all-targets` and `cargo check --workspace` clean.

---

# Update: crypto review fixes

- RSA generation rejects modulus lengths that are not multiples of 128: AWS-LC would silently round them down, leaving `CryptoKey.algorithm.modulusLength` overstated. This narrows the earlier arbitrary-size claim, not private-key import. The WebCrypto Generate Key algorithms for [RSASSA-PKCS1-v1_5](https://www.w3.org/TR/WebCryptoAPI/#rsassa-pkcs1-operations-generate-key), [RSA-PSS](https://www.w3.org/TR/WebCryptoAPI/#rsa-pss-operations-generate-key) and [RSA-OAEP](https://www.w3.org/TR/WebCryptoAPI/#rsa-oaep-operations-generate-key) require a modulus length equal to the request and specify `OperationError` on generation failure. They do not prescribe a mandatory list of sizes; [§6.1](https://www.w3.org/TR/WebCryptoAPI/#security-implementers) also discusses implementation-specific key-size limits. Rejecting a size the provider cannot generate exactly is therefore allowed; silently substituting a shorter key is not. Supported sizes outside the safe API's fixed list and exponents 3/65537 remain available.
- AES-GCM `SubtleCrypto.supports()` accepts the same nonempty, EVP-representable IV lengths as encrypt/decrypt, including their wrap/unwrap fallbacks; empty IVs and invalid tag lengths still report false.
- EC raw/SPKI imports check SEC1 point tags and lengths before EVP validates the point. Uncompressed (`0x04`) and compressed (`0x02`/`0x03`) points remain supported, while hybrid (`0x06`/`0x07`) encodings reject as required by SEC1 §2.3.4 and [RFC 5480 §2.2](https://www.rfc-editor.org/rfc/rfc5480#section-2.2).
- RSA/EC PKCS#8 imports normalise RFC 5958 v2 envelopes to v1 before provider validation, preserving the algorithm identifier and private-key bytes. The optional outer public key must match the private key before it is discarded; EC accepts compressed and uncompressed points, but not hybrid encodings. Other envelope fields are retained for provider validation, and duplicate or misordered known fields reject rather than disappearing during re-encoding. EC stores the normalised envelope so subsequent signing, derivation and export also work. `tests/smoke/crypto_pkcs8.ts` covers all three RSA algorithms, ECDSA/ECDH on all three curves, attribute-bearing documents, and mismatched public-key rejection.
- RSASSA-PKCS1-v1_5 signing failures now return `OperationError`, matching the RSA-PSS path, rather than misreporting a valid key as malformed. The smoke regression checks 512-bit keys with SHA-384/SHA-512 (DigestInfo plus padding does not fit), with SHA-256 as a successful boundary control. Key-parse failures retain their existing error mapping.
