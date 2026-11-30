// Copyright 2018-2026 the Deno authors. MIT license.

//! ASN.1 wire formats (SPKI, PKCS#8, PKCS#1, ECDSA-Sig-Value) expressed
//! with the `der` crate.
//!
//! This module only encodes/decodes structures. It performs no
//! cryptographic operation and decides no cryptographic validity: every
//! key or signature parsed here is subsequently parsed/used through
//! aws-lc (see [`crate::evp`]) before it is trusted.

use der::Decode;
use der::Encode;
use der::Sequence;
use der::asn1::AnyRef;
use der::asn1::BitStringRef;
use der::asn1::ObjectIdentifier;
use der::asn1::OctetStringRef;
use der::asn1::UintRef;

pub const RSA_ENCRYPTION_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.2.840.113549.1.1.1");
pub const EC_PUBLIC_KEY_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.2.840.10045.2.1");
pub const ID_SECP256R1_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.2.840.10045.3.1.7");
pub const ID_SECP384R1_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.3.132.0.34");
pub const ID_SECP521R1_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.3.132.0.35");
pub const ED25519_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.3.101.112");
pub const X25519_OID: ObjectIdentifier =
  ObjectIdentifier::new_unwrap("1.3.101.110");

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct AlgorithmIdentifierRef<'a> {
  pub oid: ObjectIdentifier,
  pub parameters: Option<AnyRef<'a>>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct SubjectPublicKeyInfoRef<'a> {
  pub algorithm: AlgorithmIdentifierRef<'a>,
  pub subject_public_key: BitStringRef<'a>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct PrivateKeyInfoRef<'a> {
  pub version: u8,
  pub algorithm: AlgorithmIdentifierRef<'a>,
  pub private_key: OctetStringRef<'a>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct RsaPublicKeyRef<'a> {
  pub modulus: UintRef<'a>,
  pub public_exponent: UintRef<'a>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct RsaPrivateKeyRef<'a> {
  pub version: u8,
  pub modulus: UintRef<'a>,
  pub public_exponent: UintRef<'a>,
  pub private_exponent: UintRef<'a>,
  pub prime1: UintRef<'a>,
  pub prime2: UintRef<'a>,
  pub exponent1: UintRef<'a>,
  pub exponent2: UintRef<'a>,
  pub coefficient: UintRef<'a>,
  /// OtherPrimeInfos (SEQUENCE OF) for multi-prime keys, captured as a
  /// single ANY element; this fork rejects such keys elsewhere, the
  /// field only keeps the DER shape faithful.
  pub other_prime_infos: Option<AnyRef<'a>>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq, Sequence)]
pub struct EcdsaSignatureRef<'a> {
  pub r: UintRef<'a>,
  pub s: UintRef<'a>,
}

fn null_params() -> AnyRef<'static> {
  AnyRef::new(der::Tag::Null, &[]).expect("empty NULL is valid")
}

/// Encode a `SubjectPublicKeyInfo` for `oid` with optional OID parameters
/// (a curve OID) or, when `params_null` is set, the ASN.1 NULL parameters
/// RSA requires.
pub fn encode_spki(
  oid: ObjectIdentifier,
  params_oid: Option<&ObjectIdentifier>,
  params_null: bool,
  public_key: &[u8],
) -> Result<Vec<u8>, der::Error> {
  let parameters = if let Some(p) = params_oid {
    Some(AnyRef::from(p))
  } else if params_null {
    Some(null_params())
  } else {
    None
  };
  SubjectPublicKeyInfoRef {
    algorithm: AlgorithmIdentifierRef { oid, parameters },
    subject_public_key: BitStringRef::from_bytes(public_key)?,
  }
  .to_der()
}

pub fn parse_spki(
  der_bytes: &[u8],
) -> Result<SubjectPublicKeyInfoRef<'_>, der::Error> {
  SubjectPublicKeyInfoRef::from_der(der_bytes)
}

/// Encode a PKCS#8 v1 `PrivateKeyInfo`. `private_key` is the content of
/// the privateKey OCTET STRING (algorithm-specific bytes).
pub fn encode_pkcs8(
  oid: ObjectIdentifier,
  params_oid: Option<&ObjectIdentifier>,
  params_null: bool,
  private_key: &[u8],
) -> Result<Vec<u8>, der::Error> {
  let parameters = if let Some(p) = params_oid {
    Some(AnyRef::from(p))
  } else if params_null {
    Some(null_params())
  } else {
    None
  };
  PrivateKeyInfoRef {
    version: 0,
    algorithm: AlgorithmIdentifierRef { oid, parameters },
    private_key: OctetStringRef::new(private_key)?,
  }
  .to_der()
}

pub fn parse_pkcs8(
  der_bytes: &[u8],
) -> Result<PrivateKeyInfoRef<'_>, der::Error> {
  PrivateKeyInfoRef::from_der(der_bytes)
}

/// Wrap a PKCS#1 `RSAPrivateKey` as a PKCS#8 document (for EVP parsing).
pub fn rsa_pkcs1_to_pkcs8(pkcs1: &[u8]) -> Result<Vec<u8>, der::Error> {
  encode_pkcs8(RSA_ENCRYPTION_OID, None, true, pkcs1)
}

/// Wrap a PKCS#1 `RSAPublicKey` as an SPKI document (for EVP parsing).
pub fn rsa_pkcs1_to_spki(pkcs1: &[u8]) -> Result<Vec<u8>, der::Error> {
  encode_spki(RSA_ENCRYPTION_OID, None, true, pkcs1)
}

/// Wrap an uncompressed/compressed EC point as an SPKI document.
pub fn ec_point_to_spki(
  curve_oid: ObjectIdentifier,
  point: &[u8],
) -> Result<Vec<u8>, der::Error> {
  encode_spki(EC_PUBLIC_KEY_OID, Some(&curve_oid), false, point)
}

/// Transcode a raw `r || s` ECDSA signature to DER (ECDSA-Sig-Value).
pub fn ecdsa_raw_to_der(
  raw: &[u8],
  coordinate_len: usize,
) -> Result<Vec<u8>, der::Error> {
  if raw.len() != coordinate_len * 2 {
    return Err(
      der::ErrorKind::Length {
        tag: der::Tag::Sequence,
      }
      .into(),
    );
  }
  EcdsaSignatureRef {
    r: UintRef::new(&raw[..coordinate_len])?,
    s: UintRef::new(&raw[coordinate_len..])?,
  }
  .to_der()
}

/// Transcode a DER ECDSA-Sig-Value to raw `r || s`, left-padding each
/// integer to `coordinate_len` and rejecting wider integers.
pub fn ecdsa_der_to_raw(
  der_bytes: &[u8],
  coordinate_len: usize,
) -> Result<Vec<u8>, der::Error> {
  let sig = EcdsaSignatureRef::from_der(der_bytes)?;
  let mut out = vec![0u8; coordinate_len * 2];
  for (i, int) in [sig.r, sig.s].iter().enumerate() {
    let bytes = int.as_bytes();
    if bytes.len() > coordinate_len {
      return Err(
        der::ErrorKind::Length {
          tag: der::Tag::Integer,
        }
        .into(),
      );
    }
    let offset = (i + 1) * coordinate_len - bytes.len();
    out[offset..offset + bytes.len()].copy_from_slice(bytes);
  }
  Ok(out)
}
