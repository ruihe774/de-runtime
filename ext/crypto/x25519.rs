// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::agreement;
use aws_lc_rs::rand::SecureRandom as _;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use der::Encode as _;
use der::asn1::OctetStringRef;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum X25519Error {
  #[class("DOMExceptionOperationError")]
  #[error("Failed to export key")]
  FailedExport,
  #[class("DOMExceptionDataError")]
  #[error("Invalid key data")]
  InvalidKeyLength,
  #[class(generic)]
  #[error(transparent)]
  Der(#[from] der::Error),
}

/// Rust-callable wrapper for [`op_crypto_generate_x25519_keypair`].
pub fn generate_x25519_keypair(pkey: &mut [u8], pubkey: &mut [u8]) {
  let rng = aws_lc_rs::rand::SystemRandom::new();
  rng.fill(pkey).expect("failed to fill x25519 private key");
  pubkey.copy_from_slice(&x25519_public_key_bytes(pkey));
}

fn x25519_public_key_bytes(private_key: &[u8]) -> [u8; 32] {
  let key =
    agreement::PrivateKey::from_private_key(&agreement::X25519, private_key)
      .expect("Expected byteLength 32");
  let public = key.compute_public_key().expect("x25519 public key");
  public
    .as_ref()
    .try_into()
    .expect("x25519 public key is 32 bytes")
}

pub(crate) fn x25519_public_key(private_key: &[u8]) -> String {
  use base64::Engine;
  BASE64_URL_SAFE_NO_PAD.encode(x25519_public_key_bytes(private_key))
}

/// Compute the X25519 shared secret from a raw 32-byte private key
/// `k` and 32-byte peer public key `u`, writing into `secret`. Returns
/// `Ok(true)` if the shared secret is invalid (a low-order peer point,
/// which aws-lc itself rejects), in which case the caller must reject.
/// Called from [`crate::subtle_derive_bits::run`].
pub(crate) fn x25519_derive_bits(
  k: &[u8],
  u: &[u8],
  secret: &mut [u8],
) -> Result<bool, X25519Error> {
  let k: &[u8; 32] = k.try_into().map_err(|_| X25519Error::InvalidKeyLength)?;
  let u: &[u8; 32] = u.try_into().map_err(|_| X25519Error::InvalidKeyLength)?;
  let Ok(private) =
    agreement::PrivateKey::from_private_key(&agreement::X25519, k)
  else {
    return Ok(true);
  };
  let result = agreement::agree(
    &private,
    agreement::UnparsedPublicKey::new(&agreement::X25519, u),
    true,
    |shared| {
      secret.copy_from_slice(shared);
      Ok(false)
    },
  );
  match result {
    Ok(is_invalid) => Ok(is_invalid),
    Err(_) => Ok(true),
  }
}

// id-X25519 OBJECT IDENTIFIER ::= { 1 3 101 110 }
#[allow(dead_code, reason = "used by node_interop and subtle_import_key")]
pub const X25519_OID: der::asn1::ObjectIdentifier = crate::formats::X25519_OID;

pub(crate) fn export_spki_x25519(
  pubkey: &[u8],
) -> Result<Vec<u8>, X25519Error> {
  crate::formats::encode_spki(X25519_OID, None, false, pubkey)
    .map_err(|_| X25519Error::FailedExport)
}

pub(crate) fn export_pkcs8_x25519(pkey: &[u8]) -> Result<Vec<u8>, X25519Error> {
  // CurvePrivateKey ::= OCTET STRING wrapping the raw seed.
  let inner = OctetStringRef::new(pkey)?.to_der()?;
  crate::formats::encode_pkcs8(X25519_OID, None, false, &inner)
    .map_err(|_| X25519Error::FailedExport)
}
