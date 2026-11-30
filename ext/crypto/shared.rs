// Copyright 2018-2026 the Deno authors. MIT license.

use std::borrow::Cow;

use aws_lc_rs::signature::EcdsaKeyPair;
use aws_lc_rs::signature::KeyPair as _;
use deno_core::JsBuffer;
use deno_core::ToV8;
use deno_core::convert::Uint8Array;
use der::Decode as _;
use der::Encode as _;
use serde::Deserialize;
use serde::Serialize;

pub use crate::formats::ID_SECP256R1_OID;
pub use crate::formats::ID_SECP384R1_OID;
pub use crate::formats::ID_SECP521R1_OID;
pub use crate::formats::RSA_ENCRYPTION_OID;

#[derive(Serialize, Deserialize, Copy, Clone, Eq, PartialEq)]
pub enum ShaHash {
  #[serde(rename = "SHA-1")]
  Sha1,
  #[serde(rename = "SHA-256")]
  Sha256,
  #[serde(rename = "SHA-384")]
  Sha384,
  #[serde(rename = "SHA-512")]
  Sha512,
}

#[derive(Serialize, Deserialize, Copy, Clone, Eq, PartialEq, Debug)]
pub enum EcNamedCurve {
  #[serde(rename = "P-256")]
  P256,
  #[serde(rename = "P-384")]
  P384,
  #[serde(rename = "P-521")]
  P521,
}

impl EcNamedCurve {
  pub fn coordinate_len(self) -> usize {
    match self {
      EcNamedCurve::P256 => 32,
      EcNamedCurve::P384 => 48,
      EcNamedCurve::P521 => 66,
    }
  }

  pub fn oid(self) -> der::asn1::ObjectIdentifier {
    match self {
      EcNamedCurve::P256 => ID_SECP256R1_OID,
      EcNamedCurve::P384 => ID_SECP384R1_OID,
      EcNamedCurve::P521 => ID_SECP521R1_OID,
    }
  }

  pub fn signing_algorithm(
    self,
  ) -> &'static aws_lc_rs::signature::EcdsaSigningAlgorithm {
    match self {
      EcNamedCurve::P256 => {
        &aws_lc_rs::signature::ECDSA_P256_SHA256_FIXED_SIGNING
      }
      EcNamedCurve::P384 => {
        &aws_lc_rs::signature::ECDSA_P384_SHA384_FIXED_SIGNING
      }
      EcNamedCurve::P521 => {
        &aws_lc_rs::signature::ECDSA_P521_SHA512_FIXED_SIGNING
      }
    }
  }

  pub fn agreement_algorithm(self) -> &'static aws_lc_rs::agreement::Algorithm {
    match self {
      EcNamedCurve::P256 => &aws_lc_rs::agreement::ECDH_P256,
      EcNamedCurve::P384 => &aws_lc_rs::agreement::ECDH_P384,
      EcNamedCurve::P521 => &aws_lc_rs::agreement::ECDH_P521,
    }
  }
}

/// Extract the uncompressed public point from EC key material stored
/// either as a (possibly compressed) point or as a PKCS#8 private key.
pub fn ec_public_point_from(
  is_public: bool,
  data: &[u8],
  named_curve: EcNamedCurve,
) -> Result<Vec<u8>, SharedError> {
  if is_public {
    crate::evp::ec_public_point(named_curve.oid(), data)
      .ok_or(SharedError::ExpectedValidPublicECKey)
  } else {
    let key_pair =
      EcdsaKeyPair::from_pkcs8(named_curve.signing_algorithm(), data)
        .map_err(|_| SharedError::ExpectedValidPrivateECKey)?;
    Ok(key_pair.public_key().as_ref().to_vec())
  }
}

/// Convert RSA private key material (PKCS#1) to its PKCS#1 public key.
pub fn rsa_public_key_from_private(
  pkcs1_private: &[u8],
) -> Result<Vec<u8>, SharedError> {
  let private_key = crate::formats::RsaPrivateKeyRef::from_der(pkcs1_private)
    .map_err(|_| SharedError::ExpectedValidPrivateKey)?;
  crate::formats::RsaPublicKeyRef {
    modulus: private_key.modulus,
    public_exponent: private_key.public_exponent,
  }
  .to_der()
  .map_err(|_| SharedError::ExpectedValidPublicKey)
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase", tag = "type", content = "data")]
pub enum V8RawKeyData {
  Secret(JsBuffer),
  Private(JsBuffer),
  Public(JsBuffer),
}

#[derive(ToV8)]
#[to_v8(tag = "type", content = "data")]
pub enum RustRawKeyData {
  Secret(Uint8Array),
  Private(Uint8Array),
  Public(Uint8Array),
}

/// Owned WebCrypto key material, wrapped by a V8 garbage-collected handle
/// ([`crate::key_store::CryptoKeyHandle`]).
///
/// This mirrors [`V8RawKeyData`], but owns its bytes (rather than borrowing a
/// `JsBuffer`) so the key material can live in Rust - held alive by the cppgc
/// handle that JavaScript stores on the `CryptoKey` - instead of being
/// serialized back to JavaScript and passed to every operation.
///
/// The `Raw` variant is key material that is stored verbatim (e.g.
/// Ed25519/X25519 public key bytes) and carries no `secret`/`private`/
/// `public` tag.
#[derive(Debug, Clone)]
pub enum RawKeyData {
  Secret(Box<[u8]>),
  Private(Box<[u8]>),
  Public(Box<[u8]>),
  Raw(Box<[u8]>),
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyKind {
  Secret,
  Private,
  Public,
  Raw,
}

/// Wire representation used by the key store insert op. JavaScript passes a
/// `{ kind, data }` object.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsertKeyData {
  kind: KeyKind,
  data: Option<JsBuffer>,
}

/// Wire representation used by the key store get op, returned to JavaScript for
/// export, structured clone and node:crypto interop.
#[derive(ToV8)]
pub struct StoredKeyData {
  kind: &'static str,
  data: Option<Uint8Array>,
}

fn into_boxed(buf: Option<JsBuffer>) -> Box<[u8]> {
  buf.map(|b| b.as_ref().into()).unwrap_or_default()
}

impl From<InsertKeyData> for RawKeyData {
  fn from(data: InsertKeyData) -> Self {
    match data.kind {
      KeyKind::Secret => RawKeyData::Secret(into_boxed(data.data)),
      KeyKind::Private => RawKeyData::Private(into_boxed(data.data)),
      KeyKind::Public => RawKeyData::Public(into_boxed(data.data)),
      KeyKind::Raw => RawKeyData::Raw(into_boxed(data.data)),
    }
  }
}

impl RawKeyData {
  pub fn to_stored_key_data(&self) -> StoredKeyData {
    let tagged = |kind, b: &[u8]| StoredKeyData {
      kind,
      data: Some(b.to_vec().into()),
    };
    match self {
      RawKeyData::Secret(b) => tagged("secret", b),
      RawKeyData::Private(b) => tagged("private", b),
      RawKeyData::Public(b) => tagged("public", b),
      RawKeyData::Raw(b) => tagged("raw", b),
    }
  }

  /// The raw key bytes, regardless of the secret/private/public/raw tag.
  pub fn bytes(&self) -> &[u8] {
    match self {
      RawKeyData::Secret(b)
      | RawKeyData::Private(b)
      | RawKeyData::Public(b)
      | RawKeyData::Raw(b) => b,
    }
  }

  pub fn as_rsa_public_key(&self) -> Result<Cow<'_, [u8]>, SharedError> {
    match self {
      RawKeyData::Public(data) => Ok(Cow::Borrowed(data)),
      RawKeyData::Private(data) => {
        Ok(Cow::Owned(rsa_public_key_from_private(data)?))
      }
      _ => Err(SharedError::ExpectedPublicKey),
    }
  }

  pub fn as_rsa_private_key(&self) -> Result<&[u8], SharedError> {
    match self {
      RawKeyData::Private(data) => Ok(data),
      _ => Err(SharedError::ExpectedPrivateKey),
    }
  }

  pub fn as_secret_key(&self) -> Result<&[u8], SharedError> {
    match self {
      RawKeyData::Secret(data) => Ok(data),
      _ => Err(SharedError::ExpectedSecretKey),
    }
  }

  pub fn as_ec_public_key(
    &self,
    named_curve: EcNamedCurve,
  ) -> Result<Vec<u8>, SharedError> {
    match self {
      RawKeyData::Public(data) => ec_public_point_from(true, data, named_curve),
      RawKeyData::Private(data) => {
        ec_public_point_from(false, data, named_curve)
      }
      _ => unreachable!(),
    }
  }

  pub fn as_ec_private_key(&self) -> Result<&[u8], SharedError> {
    match self {
      RawKeyData::Private(data) => Ok(data),
      _ => Err(SharedError::ExpectedPrivateKey),
    }
  }
}

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum SharedError {
  #[class(type)]
  #[error("expected valid private key")]
  ExpectedValidPrivateKey,
  #[class(type)]
  #[error("expected valid public key")]
  ExpectedValidPublicKey,
  #[class(type)]
  #[error("expected valid private EC key")]
  ExpectedValidPrivateECKey,
  #[class(type)]
  #[error("expected valid public EC key")]
  ExpectedValidPublicECKey,
  #[class(type)]
  #[error("expected private key")]
  ExpectedPrivateKey,
  #[class(type)]
  #[error("expected public key")]
  ExpectedPublicKey,
  #[class(type)]
  #[error("expected secret key")]
  ExpectedSecretKey,
  #[class("DOMExceptionOperationError")]
  #[error("failed to decode private key")]
  FailedDecodePrivateKey,
  #[class("DOMExceptionOperationError")]
  #[error("failed to decode public key")]
  FailedDecodePublicKey,
  #[class("DOMExceptionNotSupportedError")]
  #[error("unsupported format")]
  UnsupportedFormat,
  #[class(type)]
  #[error("invalid crypto key handle")]
  InvalidKeyHandle,
  #[class(type)]
  #[error("Illegal constructor")]
  #[property("code" = "ERR_ILLEGAL_CONSTRUCTOR")]
  IllegalConstructor,
  #[class(type)]
  #[error("invalid CryptoKey type")]
  InvalidKeyType,
}

#[allow(
  dead_code,
  reason = "V8RawKeyData accessors fronted the legacy op_crypto_sign/verify path; \
            kept for completeness while the per-op key-handling helpers are \
            still being merged into the cppgc impl"
)]
impl V8RawKeyData {
  pub fn as_rsa_public_key(&self) -> Result<Cow<'_, [u8]>, SharedError> {
    match self {
      V8RawKeyData::Public(data) => Ok(Cow::Borrowed(data)),
      V8RawKeyData::Private(data) => {
        Ok(Cow::Owned(rsa_public_key_from_private(data)?))
      }
      _ => Err(SharedError::ExpectedPublicKey),
    }
  }

  pub fn as_rsa_private_key(&self) -> Result<&[u8], SharedError> {
    match self {
      V8RawKeyData::Private(data) => Ok(data),
      _ => Err(SharedError::ExpectedPrivateKey),
    }
  }

  pub fn as_secret_key(&self) -> Result<&[u8], SharedError> {
    match self {
      V8RawKeyData::Secret(data) => Ok(data),
      _ => Err(SharedError::ExpectedSecretKey),
    }
  }

  pub fn as_ec_public_key(
    &self,
    named_curve: EcNamedCurve,
  ) -> Result<Vec<u8>, SharedError> {
    match self {
      V8RawKeyData::Public(data) => {
        ec_public_point_from(true, data, named_curve)
      }
      V8RawKeyData::Private(data) => {
        ec_public_point_from(false, data, named_curve)
      }
      // Should never reach here.
      V8RawKeyData::Secret(_) => unreachable!(),
    }
  }

  pub fn as_ec_private_key(&self) -> Result<&[u8], SharedError> {
    match self {
      V8RawKeyData::Private(data) => Ok(data),
      _ => Err(SharedError::ExpectedPrivateKey),
    }
  }
}
