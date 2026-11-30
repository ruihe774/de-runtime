// Copyright 2018-2026 the Deno authors. MIT license.

//! ASN.1 wire formats (SPKI, PKCS#8, PKCS#1, ECDSA-Sig-Value) expressed
//! with the RustCrypto format crates: `spki`, `pkcs8`, `pkcs1` and `der`.
//!
//! These crates only encode/decode structures. This module performs no
//! cryptographic operation and decides no cryptographic validity: every
//! key or signature parsed here is subsequently parsed/used through
//! aws-lc (see [`crate::evp`]) before it is trusted.

use der::Decode;
use der::Encode;
use der::Reader;
use der::SliceReader;
use der::Tag;
use der::TagNumber;
use der::Tagged;
use der::asn1::AnyRef;
use der::asn1::BitStringRef;
use der::asn1::ObjectIdentifier;
use der::asn1::OctetStringRef;
use der::asn1::SequenceRef;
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

/// Algorithm parameters: a curve OID, the ASN.1 NULL RSA requires, or
/// absent.
fn parameters<'a>(
  params_oid: Option<&'a ObjectIdentifier>,
  params_null: bool,
) -> Option<AnyRef<'a>> {
  if let Some(p) = params_oid {
    Some(AnyRef::from(p))
  } else if params_null {
    Some(AnyRef::NULL)
  } else {
    None
  }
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
  spki::SubjectPublicKeyInfo {
    algorithm: spki::AlgorithmIdentifierRef {
      oid,
      parameters: parameters(params_oid, params_null),
    },
    subject_public_key: BitStringRef::from_bytes(public_key)?,
  }
  .to_der()
}

pub fn parse_spki(
  der_bytes: &[u8],
) -> Result<spki::SubjectPublicKeyInfoRef<'_>, der::Error> {
  spki::SubjectPublicKeyInfoRef::from_der(der_bytes)
}

/// Encode a PKCS#8 `PrivateKeyInfo`. `private_key` is the content of the
/// privateKey OCTET STRING (algorithm-specific bytes).
pub fn encode_pkcs8(
  oid: ObjectIdentifier,
  params_oid: Option<&ObjectIdentifier>,
  params_null: bool,
  private_key: &[u8],
) -> Result<Vec<u8>, der::Error> {
  pkcs8::PrivateKeyInfoRef::new(
    spki::AlgorithmIdentifierRef {
      oid,
      parameters: parameters(params_oid, params_null),
    },
    OctetStringRef::new(private_key)?,
  )
  .to_der()
}

pub fn parse_pkcs8(
  der_bytes: &[u8],
) -> Result<pkcs8::PrivateKeyInfoRef<'_>, der::Error> {
  pkcs8::PrivateKeyInfoRef::from_der(der_bytes)
}

/// Remove v2's outer publicKey; callers must check its consistency before
/// trusting the key. Preserve attributes and extensions for provider validation
/// instead of silently discarding them through PrivateKeyInfo's lossy encoder.
pub fn pkcs8_to_v1(der_bytes: &[u8]) -> Result<Vec<u8>, der::Error> {
  if parse_pkcs8(der_bytes)?.public_key.is_none() {
    return Ok(der_bytes.to_vec());
  }
  let sequence = <&SequenceRef>::from_der(der_bytes)?;
  let mut reader = SliceReader::new(sequence.as_bytes())?;
  reader.decode::<pkcs8::Version>()?;
  let mut contents = pkcs8::Version::V1.to_der()?;
  let mut seen_attributes = false;
  let mut seen_public_key = false;
  while !reader.is_finished() {
    let field = reader.decode::<AnyRef>()?;
    if let Tag::ContextSpecific {
      number,
      constructed,
    } = field.tag()
    {
      match number {
        TagNumber(0) if constructed && !seen_attributes && !seen_public_key => {
          seen_attributes = true;
        }
        TagNumber(1) if !constructed && !seen_public_key => {
          seen_public_key = true;
          continue;
        }
        TagNumber(0) | TagNumber(1) => {
          return Err(field.tag().value_error().into());
        }
        _ => {}
      }
    }
    field.encode_to_vec(&mut contents)?;
  }
  AnyRef::new(Tag::Sequence, &contents)?.to_der()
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

#[derive(Clone, Copy, Debug, Eq, PartialEq, der::Sequence)]
struct EcdsaSignatureRef<'a> {
  r: UintRef<'a>,
  s: UintRef<'a>,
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

#[cfg(test)]
mod tests {
  use super::*;

  // One Attribute: OID 1.2.3 with a SET containing NULL.
  const ATTRIBUTES: &[u8] = &[
    0xa0, 0x0a, 0x30, 0x08, 0x06, 0x02, 0x2a, 0x03, 0x31, 0x02, 0x05, 0x00,
  ];

  #[test]
  fn pkcs8_normalization_preserves_attributes_and_extensions() {
    let v1 = encode_pkcs8(RSA_ENCRYPTION_OID, None, true, &[0]).unwrap();
    let fields = <&SequenceRef>::from_der(&v1).unwrap().as_bytes();
    for attributes in [&[][..], &[0xa0, 0x00], ATTRIBUTES] {
      for extensions in [&[][..], &[0xa2, 0x02, 0x05, 0x00]] {
        let mut expected = fields.to_vec();
        expected.extend_from_slice(attributes);
        let mut v2 = expected.clone();
        v2[2] = 1;
        v2.extend_from_slice(&[0x81, 0x02, 0x00, 0x42]);
        expected.extend_from_slice(extensions);
        v2.extend_from_slice(extensions);
        let expected = AnyRef::new(Tag::Sequence, &expected)
          .unwrap()
          .to_der()
          .unwrap();
        let v2 = AnyRef::new(Tag::Sequence, &v2).unwrap().to_der().unwrap();
        assert_eq!(pkcs8_to_v1(&v2).unwrap(), expected);
        assert_eq!(pkcs8_to_v1(&expected).unwrap(), expected);
      }
    }
  }

  #[test]
  fn pkcs8_normalization_rejects_duplicate_or_misordered_fields() {
    let v1 = encode_pkcs8(RSA_ENCRYPTION_OID, None, true, &[0]).unwrap();
    let fields = <&SequenceRef>::from_der(&v1).unwrap().as_bytes();
    let public_key: &[u8] = &[0x81, 2, 0, 0x42];
    for tail in [
      // Duplicate attributes, attributes after publicKey, and duplicate
      // publicKey fields in explicit and implicit encodings.
      [ATTRIBUTES, ATTRIBUTES, public_key].concat(),
      [public_key, ATTRIBUTES].concat(),
      [public_key, &[0xa1, 4, 3, 2, 0, 0x42]].concat(),
      [public_key, public_key].concat(),
    ] {
      let mut contents = fields.to_vec();
      contents[2] = 1;
      contents.extend_from_slice(&tail);
      let input = AnyRef::new(Tag::Sequence, &contents)
        .unwrap()
        .to_der()
        .unwrap();
      assert!(pkcs8_to_v1(&input).is_err(), "accepted {input:02x?}");
    }
  }

  #[test]
  fn ecdsa_integer_sign_padding_and_zero() {
    // Strip fixed-width zero padding, but add DER's sign-protecting zero.
    let raw = [0x80, 0x01, 0x00, 0x01];
    let der = [0x30, 0x08, 0x02, 0x03, 0x00, 0x80, 0x01, 0x02, 0x01, 0x01];
    assert_eq!(ecdsa_raw_to_der(&raw, 2).unwrap(), der);
    assert_eq!(ecdsa_der_to_raw(&der, 2).unwrap(), raw);

    // Zero is a valid ASN.1 integer (not a valid ECDSA scalar); validity
    // belongs to the provider, not this wire-format conversion.
    let zero_der = [0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00];
    assert_eq!(ecdsa_raw_to_der(&[0; 4], 2).unwrap(), zero_der);
    assert_eq!(ecdsa_der_to_raw(&zero_der, 2).unwrap(), [0; 4]);
  }

  #[test]
  fn ecdsa_short_integers_are_left_padded() {
    let der = [0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x7f];
    for coordinate_len in [32, 48, 66] {
      let mut expected = vec![0; coordinate_len * 2];
      expected[coordinate_len - 1] = 1;
      expected[coordinate_len * 2 - 1] = 0x7f;
      assert_eq!(ecdsa_der_to_raw(&der, coordinate_len).unwrap(), expected);
      assert_eq!(ecdsa_raw_to_der(&expected, coordinate_len).unwrap(), der);
    }
  }

  #[test]
  fn ecdsa_p521_long_form_sequence_length() {
    // P-521's 66-byte components require a long-form SEQUENCE length.
    let mut raw = vec![0; 132];
    raw[0] = 1;
    raw[66] = 1;
    let mut expected = vec![0x30, 0x81, 0x88, 0x02, 0x42];
    expected.extend_from_slice(&raw[..66]);
    expected.extend_from_slice(&[0x02, 0x42]);
    expected.extend_from_slice(&raw[66..]);
    assert_eq!(ecdsa_raw_to_der(&raw, 66).unwrap(), expected);
    assert_eq!(ecdsa_der_to_raw(&expected, 66).unwrap(), raw);
  }

  #[test]
  fn ecdsa_rejects_oversized_integers_and_wrong_raw_lengths() {
    // Check each integer independently: no truncation of r or s.
    for der in [
      &[0x30, 0x08, 0x02, 0x03, 0x01, 0x00, 0x00, 0x02, 0x01, 0x01][..],
      &[0x30, 0x08, 0x02, 0x01, 0x01, 0x02, 0x03, 0x01, 0x00, 0x00][..],
    ] {
      assert!(ecdsa_der_to_raw(der, 2).is_err());
    }
    for coordinate_len in [32, 48, 66] {
      for len in [0, coordinate_len * 2 - 1, coordinate_len * 2 + 1] {
        assert!(ecdsa_raw_to_der(&vec![0; len], coordinate_len).is_err());
      }
    }
  }

  #[test]
  fn ecdsa_rejects_noncanonical_or_malformed_der() {
    for der in [
      &[][..],
      // Negative r, redundant sign padding, and an empty INTEGER.
      &[0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01],
      &[0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01],
      &[0x30, 0x05, 0x02, 0x00, 0x02, 0x01, 0x01],
      // Missing s, a truncated SEQUENCE, and trailing bytes.
      &[0x30, 0x03, 0x02, 0x01, 0x01],
      &[0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01],
      &[0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00],
      // Nonminimal length encoding and an indefinite-length SEQUENCE.
      &[0x30, 0x81, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01],
      &[0x30, 0x80, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00, 0x00],
    ] {
      assert!(ecdsa_der_to_raw(der, 32).is_err(), "accepted {der:02x?}");
    }
  }
}
