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
