// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::encoding::AsBigEndian as _;
use aws_lc_rs::signature::EcdsaKeyPair;
use aws_lc_rs::signature::KeyPair as _;
use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use deno_core::ToV8;
use deno_core::convert::Uint8Array;
use der::Decode as _;
use der::asn1::UintRef;
use serde::Deserialize;

use crate::formats;
use crate::shared::*;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum ExportKeyError {
  #[class(inherit)]
  #[error(transparent)]
  General(
    #[from]
    #[inherit]
    SharedError,
  ),
  #[class(generic)]
  #[error(transparent)]
  Der(#[from] der::Error),
  #[class("DOMExceptionNotSupportedError")]
  #[error("Unsupported named curve")]
  UnsupportedNamedCurve,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportKeyOptions {
  format: ExportKeyFormat,
  #[serde(flatten)]
  algorithm: ExportKeyAlgorithm,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportKeyFormat {
  Raw,
  Pkcs8,
  Spki,
  JwkPublic,
  JwkPrivate,
  JwkSecret,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "algorithm")]
pub enum ExportKeyAlgorithm {
  #[serde(rename = "RSASSA-PKCS1-v1_5")]
  RsassaPkcs1v15 {},
  #[serde(rename = "RSA-PSS")]
  RsaPss {},
  #[serde(rename = "RSA-OAEP")]
  RsaOaep {},
  #[serde(rename = "ECDSA", rename_all = "camelCase")]
  Ecdsa { named_curve: EcNamedCurve },
  #[serde(rename = "ECDH", rename_all = "camelCase")]
  Ecdh { named_curve: EcNamedCurve },
  #[serde(rename = "AES")]
  Aes {},
  #[serde(rename = "HMAC")]
  Hmac {},
}

#[derive(ToV8)]
#[to_v8(untagged)]
pub enum ExportKeyResult {
  Raw(Uint8Array),
  Pkcs8(Uint8Array),
  Spki(Uint8Array),
  JwkSecret {
    k: String,
  },
  JwkPublicRsa {
    n: String,
    e: String,
  },
  JwkPrivateRsa {
    n: String,
    e: String,
    d: String,
    p: String,
    q: String,
    dp: String,
    dq: String,
    qi: String,
  },
  JwkPublicEc {
    x: String,
    y: String,
  },
  JwkPrivateEc {
    x: String,
    y: String,
    d: String,
  },
}

/// Rust-side entry that accepts an already-`RawKeyData` and dispatches
/// per algorithm. Used where the key material is owned
/// by Rust (the `CryptoKeyHandle` lives in the cppgc heap).
pub fn export_key_with_raw(
  opts: ExportKeyOptions,
  key_data: &crate::shared::RawKeyData,
) -> Result<ExportKeyResult, ExportKeyError> {
  match opts.algorithm {
    ExportKeyAlgorithm::RsassaPkcs1v15 {}
    | ExportKeyAlgorithm::RsaPss {}
    | ExportKeyAlgorithm::RsaOaep {} => export_key_rsa(opts.format, key_data),
    ExportKeyAlgorithm::Ecdh { named_curve }
    | ExportKeyAlgorithm::Ecdsa { named_curve } => {
      export_key_ec(opts.format, key_data, opts.algorithm, named_curve)
    }
    ExportKeyAlgorithm::Aes {} | ExportKeyAlgorithm::Hmac {} => {
      export_key_symmetric(opts.format, key_data)
    }
  }
}

impl ExportKeyOptions {
  /// Builder used by Rust-native dispatchers.
  pub fn new(format: ExportKeyFormat, algorithm: ExportKeyAlgorithm) -> Self {
    Self { format, algorithm }
  }
}

pub(crate) use export_key_ec as export_key_ec_for_subtle;
pub(crate) use export_key_rsa as export_key_rsa_for_subtle;

fn uint_to_b64(bytes: UintRef) -> String {
  BASE64_URL_SAFE_NO_PAD.encode(bytes.as_bytes())
}

fn bytes_to_b64(bytes: &[u8]) -> String {
  BASE64_URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn export_key_rsa(
  format: ExportKeyFormat,
  key_data: &RawKeyData,
) -> Result<ExportKeyResult, ExportKeyError> {
  match format {
    ExportKeyFormat::Spki => {
      let subject_public_key = &key_data.as_rsa_public_key()?;
      let spki_der = formats::encode_spki(
        formats::RSA_ENCRYPTION_OID,
        None,
        true,
        subject_public_key,
      )?;
      Ok(ExportKeyResult::Spki(spki_der.into()))
    }
    ExportKeyFormat::Pkcs8 => {
      let private_key = key_data.as_rsa_private_key()?;
      let pkcs8_der = formats::encode_pkcs8(
        formats::RSA_ENCRYPTION_OID,
        None,
        true,
        private_key,
      )?;
      Ok(ExportKeyResult::Pkcs8(pkcs8_der.into()))
    }
    ExportKeyFormat::JwkPublic => {
      let public_key = key_data.as_rsa_public_key()?;
      let public_key = formats::RsaPublicKeyRef::from_der(&public_key)
        .map_err(|_| SharedError::FailedDecodePublicKey)?;

      Ok(ExportKeyResult::JwkPublicRsa {
        n: uint_to_b64(public_key.modulus),
        e: uint_to_b64(public_key.public_exponent),
      })
    }
    ExportKeyFormat::JwkPrivate => {
      let private_key = key_data.as_rsa_private_key()?;
      // The eight PKCS#1 integers are read through a `der` structure
      // over the key's DER bytes (no sys extraction).
      let private_key = formats::RsaPrivateKeyRef::from_der(private_key)
        .map_err(|_| SharedError::FailedDecodePrivateKey)?;

      Ok(ExportKeyResult::JwkPrivateRsa {
        n: uint_to_b64(private_key.modulus),
        e: uint_to_b64(private_key.public_exponent),
        d: uint_to_b64(private_key.private_exponent),
        p: uint_to_b64(private_key.prime1),
        q: uint_to_b64(private_key.prime2),
        dp: uint_to_b64(private_key.exponent1),
        dq: uint_to_b64(private_key.exponent2),
        qi: uint_to_b64(private_key.coefficient),
      })
    }
    _ => Err(SharedError::UnsupportedFormat.into()),
  }
}

pub(crate) fn export_key_symmetric(
  format: ExportKeyFormat,
  key_data: &RawKeyData,
) -> Result<ExportKeyResult, ExportKeyError> {
  match format {
    ExportKeyFormat::JwkSecret => {
      let bytes = key_data.as_secret_key()?;

      Ok(ExportKeyResult::JwkSecret {
        k: bytes_to_b64(bytes),
      })
    }
    _ => Err(SharedError::UnsupportedFormat.into()),
  }
}

fn point_coordinates(
  point: &[u8],
  named_curve: EcNamedCurve,
) -> Result<(&[u8], &[u8]), ExportKeyError> {
  let len = named_curve.coordinate_len();
  if point.len() != 1 + 2 * len || point[0] != 0x04 {
    return Err(SharedError::FailedDecodePublicKey.into());
  }
  Ok((&point[1..1 + len], &point[1 + len..]))
}

pub(crate) fn export_key_ec(
  format: ExportKeyFormat,
  key_data: &RawKeyData,
  _algorithm: ExportKeyAlgorithm,
  named_curve: EcNamedCurve,
) -> Result<ExportKeyResult, ExportKeyError> {
  match format {
    ExportKeyFormat::Raw => {
      let point = key_data.as_ec_public_key(named_curve)?;
      Ok(ExportKeyResult::Raw(point.into()))
    }
    ExportKeyFormat::Spki => {
      let point = key_data.as_ec_public_key(named_curve)?;
      let spki_der = formats::encode_spki(
        formats::EC_PUBLIC_KEY_OID,
        Some(&named_curve.oid()),
        false,
        &point,
      )?;
      Ok(ExportKeyResult::Spki(spki_der.into()))
    }
    ExportKeyFormat::Pkcs8 => {
      // private_key is a PKCS#8 DER-encoded private key
      let private_key = key_data.as_ec_private_key()?;

      Ok(ExportKeyResult::Pkcs8(private_key.to_vec().into()))
    }
    ExportKeyFormat::JwkPublic => {
      let point = key_data.as_ec_public_key(named_curve)?;
      let (x, y) = point_coordinates(&point, named_curve)?;
      Ok(ExportKeyResult::JwkPublicEc {
        x: bytes_to_b64(x),
        y: bytes_to_b64(y),
      })
    }
    ExportKeyFormat::JwkPrivate => {
      let private_key = key_data.as_ec_private_key()?;
      let ec_key =
        EcdsaKeyPair::from_pkcs8(named_curve.signing_algorithm(), private_key)
          .map_err(|_| SharedError::FailedDecodePrivateKey)?;
      let point = ec_key.public_key().as_ref().to_vec();
      let (x, y) = point_coordinates(&point, named_curve)?;
      let d = ec_key
        .private_key()
        .as_be_bytes()
        .map_err(|_| SharedError::FailedDecodePrivateKey)?;
      Ok(ExportKeyResult::JwkPrivateEc {
        x: bytes_to_b64(x),
        y: bytes_to_b64(y),
        d: bytes_to_b64(d.as_ref()),
      })
    }
    ExportKeyFormat::JwkSecret => Err(SharedError::UnsupportedFormat.into()),
  }
}
