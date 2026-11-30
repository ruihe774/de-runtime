// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::signature::EcdsaKeyPair;
use aws_lc_rs::signature::KeyPair as _;
use base64::Engine;
use deno_core::JsBuffer;
use deno_core::ToV8;
use deno_core::convert::Uint8Array;
use der::Decode as _;
use der::Encode as _;
use der::asn1::ObjectIdentifier;
use der::asn1::UintRef;
use serde::Deserialize;

use crate::formats;
use crate::shared::*;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
#[class("DOMExceptionDataError")]
pub enum ImportKeyError {
  #[class(inherit)]
  #[error(transparent)]
  General(
    #[from]
    #[inherit]
    SharedError,
  ),
  #[error("invalid modulus")]
  InvalidModulus,
  #[error("invalid public exponent")]
  InvalidPublicExponent,
  #[error("invalid private exponent")]
  InvalidPrivateExponent,
  #[error("invalid first prime factor")]
  InvalidFirstPrimeFactor,
  #[error("invalid second prime factor")]
  InvalidSecondPrimeFactor,
  #[error("invalid first CRT exponent")]
  InvalidFirstCRTExponent,
  #[error("invalid second CRT exponent")]
  InvalidSecondCRTExponent,
  #[error("invalid CRT coefficient")]
  InvalidCRTCoefficient,
  #[error("invalid b64 coordinate")]
  InvalidB64Coordinate,
  #[error("invalid RSA public key")]
  InvalidRSAPublicKey,
  #[error("invalid RSA private key")]
  InvalidRSAPrivateKey,
  #[error("unsupported algorithm")]
  UnsupportedAlgorithm,
  #[error("public key is invalid (too long)")]
  PublicKeyTooLong,
  #[error("private key is invalid (too long)")]
  PrivateKeyTooLong,
  #[error("invalid P-256 elliptic curve point")]
  InvalidP256ECPoint,
  #[error("invalid P-384 elliptic curve point")]
  InvalidP384ECPoint,
  #[error("invalid P-521 elliptic curve point")]
  InvalidP521ECPoint,
  #[error("invalid P-256 elliptic curve SPKI data")]
  InvalidP256ECSPKIData,
  #[error("invalid P-384 elliptic curve SPKI data")]
  InvalidP384ECSPKIData,
  #[error("invalid P-521 elliptic curve SPKI data")]
  InvalidP521ECSPKIData,
  #[error("curve mismatch")]
  CurveMismatch,
  #[error("Unsupported named curve")]
  UnsupportedNamedCurve,
  #[error("invalid key data")]
  InvalidKeyData,
  #[error("invalid JWK private key")]
  InvalidJWKPrivateKey,
  #[error("expected valid PKCS#8 data")]
  ExpectedValidPkcs8Data,
  #[error("malformed parameters")]
  MalformedParameters,
  #[error(transparent)]
  Der(#[from] der::Error),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// Internal bytes shape used by [`op_crypto_import_key_inner`]. The
/// op-facing wire shape ([`KeyDataWire`]) deserializes a `JsBuffer`
/// (a JS BufferSource), but the Rust-native dispatcher in
/// [`crate::subtle_import_key`] constructs bytes directly, so this enum
/// owns a `Vec<u8>` payload that can be supplied either way.
pub enum KeyData {
  Spki(Vec<u8>),
  Pkcs8(Vec<u8>),
  Raw(Vec<u8>),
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
    #[allow(dead_code, reason = "deserialized but not directly read")]
    x: String,
    #[allow(dead_code, reason = "deserialized but not directly read")]
    y: String,
    d: String,
  },
}

/// Op-facing wire shape that matches the existing JS dispatcher's
/// `{ spki | pkcs8 | raw | jwkSecret | ... }` JSON shape. Converted into
/// [`KeyData`] before dispatch.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyDataWire {
  Spki(JsBuffer),
  Pkcs8(JsBuffer),
  Raw(JsBuffer),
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
    #[allow(dead_code, reason = "deserialized but not directly read")]
    x: String,
    #[allow(dead_code, reason = "deserialized but not directly read")]
    y: String,
    d: String,
  },
}

impl From<KeyDataWire> for KeyData {
  fn from(w: KeyDataWire) -> Self {
    match w {
      KeyDataWire::Spki(b) => KeyData::Spki(b.as_ref().to_vec()),
      KeyDataWire::Pkcs8(b) => KeyData::Pkcs8(b.as_ref().to_vec()),
      KeyDataWire::Raw(b) => KeyData::Raw(b.as_ref().to_vec()),
      KeyDataWire::JwkSecret { k } => KeyData::JwkSecret { k },
      KeyDataWire::JwkPublicRsa { n, e } => KeyData::JwkPublicRsa { n, e },
      KeyDataWire::JwkPrivateRsa {
        n,
        e,
        d,
        p,
        q,
        dp,
        dq,
        qi,
      } => KeyData::JwkPrivateRsa {
        n,
        e,
        d,
        p,
        q,
        dp,
        dq,
        qi,
      },
      KeyDataWire::JwkPublicEc { x, y } => KeyData::JwkPublicEc { x, y },
      KeyDataWire::JwkPrivateEc { x, y, d } => {
        KeyData::JwkPrivateEc { x, y, d }
      }
    }
  }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "algorithm")]
pub enum ImportKeyOptions {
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
  #[serde(rename = "AES", rename_all = "camelCase")]
  Aes {},
  #[serde(rename = "HMAC", rename_all = "camelCase")]
  Hmac {},
}

#[derive(ToV8)]
#[to_v8(untagged)]
pub enum ImportKeyResult {
  Rsa {
    raw_data: RustRawKeyData,
    modulus_length: usize,
    public_exponent: Uint8Array,
  },
  Ec {
    raw_data: RustRawKeyData,
  },
  #[allow(dead_code, reason = "variant kept for completeness")]
  Aes {
    raw_data: RustRawKeyData,
  },
  Hmac {
    raw_data: RustRawKeyData,
  },
}

/// Body of [`op_crypto_import_key`] callable from sibling Rust crates --
/// in particular the Rust-native `SubtleCrypto.importKey` dispatcher in
/// [`crate::subtle_import_key`] -- without round-tripping through the op
/// layer (which would force a JS-bound bookkeeping cost we do not need
/// when the caller is already in Rust).
pub fn op_crypto_import_key_inner(
  opts: ImportKeyOptions,
  key_data: KeyData,
) -> Result<ImportKeyResult, ImportKeyError> {
  match opts {
    ImportKeyOptions::RsassaPkcs1v15 {}
    | ImportKeyOptions::RsaPss {}
    | ImportKeyOptions::RsaOaep {} => import_key_rsa(key_data),
    ImportKeyOptions::Ecdsa { named_curve }
    | ImportKeyOptions::Ecdh { named_curve } => {
      import_key_ec(key_data, named_curve)
    }
    ImportKeyOptions::Aes {} => import_key_aes(key_data),
    ImportKeyOptions::Hmac {} => import_key_hmac(key_data),
  }
}

const BASE64_URL_SAFE_FORGIVING:
  base64::engine::general_purpose::GeneralPurpose =
  base64::engine::general_purpose::GeneralPurpose::new(
    &base64::alphabet::URL_SAFE,
    base64::engine::general_purpose::GeneralPurposeConfig::new()
      .with_decode_allow_trailing_bits(true)
      .with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent),
  );

macro_rules! jwt_b64_int_or_err {
  ($name:ident, $bytes:ident, $b64:expr, $err:tt) => {
    let $bytes = BASE64_URL_SAFE_FORGIVING
      .decode($b64)
      .map_err(|_| ImportKeyError::$err)?;
    let $name = UintRef::new(&$bytes).map_err(|_| ImportKeyError::$err)?;
  };
}

fn import_key_rsa_jwk(
  key_data: KeyData,
) -> Result<ImportKeyResult, ImportKeyError> {
  match key_data {
    KeyData::JwkPublicRsa { n, e } => {
      jwt_b64_int_or_err!(modulus, modulus_bytes, &n, InvalidModulus);
      jwt_b64_int_or_err!(
        public_exponent,
        exponent_bytes,
        &e,
        InvalidPublicExponent
      );

      let public_key = pkcs1::RsaPublicKeyRef {
        modulus,
        public_exponent,
      };

      let data = public_key
        .to_der()
        .map_err(|_| ImportKeyError::InvalidRSAPublicKey)?;

      // Cryptographic validity is aws-lc's decision, not the DER
      // parser's: the constructed key must parse through EVP.
      if crate::evp::rsa_public_key(&data).is_none() {
        return Err(ImportKeyError::InvalidRSAPublicKey);
      }

      let public_exponent =
        public_key.public_exponent.as_bytes().to_vec().into();
      let modulus_length = public_key.modulus.as_bytes().len() * 8;

      Ok(ImportKeyResult::Rsa {
        raw_data: RustRawKeyData::Public(data.into()),
        modulus_length,
        public_exponent,
      })
    }
    KeyData::JwkPrivateRsa {
      n,
      e,
      d,
      p,
      q,
      dp,
      dq,
      qi,
    } => {
      jwt_b64_int_or_err!(modulus, modulus_bytes, &n, InvalidModulus);
      jwt_b64_int_or_err!(
        public_exponent,
        exponent_bytes,
        &e,
        InvalidPublicExponent
      );
      jwt_b64_int_or_err!(
        private_exponent,
        private_bytes,
        &d,
        InvalidPrivateExponent
      );
      jwt_b64_int_or_err!(prime1, prime1_bytes, &p, InvalidFirstPrimeFactor);
      jwt_b64_int_or_err!(prime2, prime2_bytes, &q, InvalidSecondPrimeFactor);
      jwt_b64_int_or_err!(
        exponent1,
        exponent1_bytes,
        &dp,
        InvalidFirstCRTExponent
      );
      jwt_b64_int_or_err!(
        exponent2,
        exponent2_bytes,
        &dq,
        InvalidSecondCRTExponent
      );
      jwt_b64_int_or_err!(
        coefficient,
        coefficient_bytes,
        &qi,
        InvalidCRTCoefficient
      );

      let private_key = pkcs1::RsaPrivateKeyRef {
        modulus,
        public_exponent,
        private_exponent,
        prime1,
        prime2,
        exponent1,
        exponent2,
        coefficient,
        other_prime_infos: None,
      };

      let data = private_key
        .to_der()
        .map_err(|_| ImportKeyError::InvalidRSAPrivateKey)?;

      if crate::evp::rsa_private_key(&data).is_none() {
        return Err(ImportKeyError::InvalidRSAPrivateKey);
      }

      let public_exponent =
        private_key.public_exponent.as_bytes().to_vec().into();
      let modulus_length = private_key.modulus.as_bytes().len() * 8;

      Ok(ImportKeyResult::Rsa {
        raw_data: RustRawKeyData::Private(data.into()),
        modulus_length,
        public_exponent,
      })
    }
    _ => unreachable!(),
  }
}

fn import_key_rsa(
  key_data: KeyData,
) -> Result<ImportKeyResult, ImportKeyError> {
  match key_data {
    KeyData::Spki(data) => {
      let pk_info = formats::parse_spki(&data)?;
      if pk_info.algorithm.oid != RSA_ENCRYPTION_OID {
        return Err(ImportKeyError::UnsupportedAlgorithm);
      }
      let public_key = pkcs1::RsaPublicKeyRef::from_der(
        pk_info.subject_public_key.raw_bytes(),
      )?;
      // Validate the whole SPKI through aws-lc before trusting it.
      if crate::evp::EvpPkey::parse_public_spki(&data).is_none() {
        return Err(ImportKeyError::InvalidRSAPublicKey);
      }
      let raw = pk_info.subject_public_key.raw_bytes().to_vec();
      let public_exponent =
        public_key.public_exponent.as_bytes().to_vec().into();
      let modulus_length = public_key.modulus.as_bytes().len() * 8;
      Ok(ImportKeyResult::Rsa {
        raw_data: RustRawKeyData::Public(raw.into()),
        modulus_length,
        public_exponent,
      })
    }
    KeyData::Pkcs8(data) => {
      let pk_info = formats::parse_pkcs8(&data)?;
      if pk_info.algorithm.oid != RSA_ENCRYPTION_OID {
        return Err(ImportKeyError::UnsupportedAlgorithm);
      }
      let private_key =
        pkcs1::RsaPrivateKeyRef::from_der(pk_info.private_key.as_bytes())?;
      if let Some(public_key) = pk_info.public_key
        && public_key.as_bytes()
          != Some(private_key.public_key().to_der()?.as_slice())
      {
        return Err(ImportKeyError::InvalidRSAPrivateKey);
      }
      // AWS-LC rejects v2's outer publicKey. Check it before normalising
      // the envelope to v1, preserving the algorithm and private key bytes.
      let normalized = formats::pkcs8_to_v1(&data)?;
      if crate::evp::EvpPkey::parse_private_pkcs8(&normalized).is_none() {
        return Err(ImportKeyError::InvalidRSAPrivateKey);
      }
      let raw = pk_info.private_key.as_bytes().to_vec();
      let public_exponent =
        private_key.public_exponent.as_bytes().to_vec().into();
      let modulus_length = private_key.modulus.as_bytes().len() * 8;
      Ok(ImportKeyResult::Rsa {
        raw_data: RustRawKeyData::Private(raw.into()),
        modulus_length,
        public_exponent,
      })
    }
    KeyData::JwkPublicRsa { .. } | KeyData::JwkPrivateRsa { .. } => {
      import_key_rsa_jwk(key_data)
    }
    _ => Err(SharedError::UnsupportedFormat.into()),
  }
}

fn decode_b64url_to_field_bytes(
  b64: &str,
  field_len: usize,
) -> Result<Vec<u8>, ImportKeyError> {
  jwt_b64_int_or_err!(val, bytes, b64, InvalidB64Coordinate);
  let original = val.as_bytes();
  if original.len() > field_len {
    return Err(ImportKeyError::InvalidB64Coordinate);
  }
  let mut out = vec![0u8; field_len - original.len()];
  out.extend_from_slice(original);
  Ok(out)
}

fn ec_point_from_xy(x: &[u8], y: &[u8]) -> Vec<u8> {
  let mut point = Vec::with_capacity(1 + x.len() + y.len());
  point.push(0x04);
  point.extend_from_slice(x);
  point.extend_from_slice(y);
  point
}

fn invalid_ec_point(named_curve: EcNamedCurve) -> ImportKeyError {
  match named_curve {
    EcNamedCurve::P256 => ImportKeyError::InvalidP256ECPoint,
    EcNamedCurve::P384 => ImportKeyError::InvalidP384ECPoint,
    EcNamedCurve::P521 => ImportKeyError::InvalidP521ECPoint,
  }
}

fn import_key_ec_jwk(
  key_data: KeyData,
  named_curve: EcNamedCurve,
) -> Result<ImportKeyResult, ImportKeyError> {
  let field_len = named_curve.coordinate_len();
  match key_data {
    KeyData::JwkPublicEc { x, y } => {
      let x = decode_b64url_to_field_bytes(&x, field_len)?;
      let y = decode_b64url_to_field_bytes(&y, field_len)?;
      let point = ec_point_from_xy(&x, &y);
      if crate::evp::ec_public_key(named_curve.oid(), &point).is_none() {
        return Err(invalid_ec_point(named_curve));
      }
      Ok(ImportKeyResult::Ec {
        raw_data: RustRawKeyData::Public(point.into()),
      })
    }
    KeyData::JwkPrivateEc { x, y, d } => {
      let x = decode_b64url_to_field_bytes(&x, field_len)?;
      let y = decode_b64url_to_field_bytes(&y, field_len)?;
      let d = decode_b64url_to_field_bytes(&d, field_len)?;
      let point = ec_point_from_xy(&x, &y);
      // from_private_key_and_public_key checks that d and the point
      // are consistent; the resulting PKCS#8 is aws-lc's serialisation.
      let key_pair = EcdsaKeyPair::from_private_key_and_public_key(
        named_curve.signing_algorithm(),
        &d,
        &point,
      )
      .map_err(|_| ImportKeyError::InvalidJWKPrivateKey)?;
      let pkcs8 = key_pair
        .to_pkcs8v1()
        .map_err(|_| ImportKeyError::InvalidJWKPrivateKey)?;
      Ok(ImportKeyResult::Ec {
        raw_data: RustRawKeyData::Private(pkcs8.as_ref().to_vec().into()),
      })
    }
    _ => unreachable!(),
  }
}

fn curve_from_oid(oid: ObjectIdentifier) -> Option<EcNamedCurve> {
  match oid {
    ID_SECP256R1_OID => Some(EcNamedCurve::P256),
    ID_SECP384R1_OID => Some(EcNamedCurve::P384),
    ID_SECP521R1_OID => Some(EcNamedCurve::P521),
    _ => None,
  }
}

// SEC1 2.3.4 and RFC 5480 2.2 permit uncompressed and optionally
// compressed points, but not the hybrid encodings accepted by EVP.
fn valid_ec_point_encoding(point: &[u8], named_curve: EcNamedCurve) -> bool {
  let coordinate_len = named_curve.coordinate_len();
  match point.first() {
    Some(0x02 | 0x03) => point.len() == 1 + coordinate_len,
    Some(0x04) => point.len() == 1 + 2 * coordinate_len,
    _ => false,
  }
}

fn import_key_ec(
  key_data: KeyData,
  named_curve: EcNamedCurve,
) -> Result<ImportKeyResult, ImportKeyError> {
  match key_data {
    KeyData::Raw(data) => {
      // Check the wire encoding before aws-lc validates the point itself;
      // the original data is returned.
      if !valid_ec_point_encoding(&data, named_curve)
        || crate::evp::ec_public_key(named_curve.oid(), &data).is_none()
      {
        return Err(invalid_ec_point(named_curve));
      }
      Ok(ImportKeyResult::Ec {
        raw_data: RustRawKeyData::Public(data.to_vec().into()),
      })
    }
    KeyData::Pkcs8(data) => {
      let pk = formats::parse_pkcs8(&data)
        .map_err(|_| ImportKeyError::ExpectedValidPkcs8Data)?;
      let params = pk
        .algorithm
        .parameters
        .ok_or(ImportKeyError::MalformedParameters)?;
      let named_curve_alg = ObjectIdentifier::try_from(params)
        .map_err(|_| ImportKeyError::MalformedParameters)?;
      if curve_from_oid(named_curve_alg) != Some(named_curve) {
        return Err(ImportKeyError::CurveMismatch);
      }
      // Normalise v2's envelope for AWS-LC, but retain its public key
      // until it has been checked against the validated private key.
      let normalized = formats::pkcs8_to_v1(&data)?;
      let key_pair =
        EcdsaKeyPair::from_pkcs8(named_curve.signing_algorithm(), &normalized)
          .map_err(|_| ImportKeyError::ExpectedValidPkcs8Data)?;
      if let Some(public_key) = pk.public_key {
        let point = public_key
          .as_bytes()
          .ok_or(ImportKeyError::ExpectedValidPkcs8Data)?;
        if !valid_ec_point_encoding(point, named_curve)
          || crate::evp::ec_public_point(named_curve.oid(), point).as_deref()
            != Some(key_pair.public_key().as_ref())
        {
          return Err(ImportKeyError::ExpectedValidPkcs8Data);
        }
      }
      Ok(ImportKeyResult::Ec {
        raw_data: RustRawKeyData::Private(normalized.into()),
      })
    }
    KeyData::Spki(data) => {
      let pk_info = formats::parse_spki(&data)?;
      if pk_info.algorithm.oid != formats::EC_PUBLIC_KEY_OID {
        return Err(ImportKeyError::UnsupportedAlgorithm);
      }
      let params = pk_info
        .algorithm
        .parameters
        .ok_or(ImportKeyError::MalformedParameters)?;
      let named_curve_alg = ObjectIdentifier::try_from(params)
        .map_err(|_| ImportKeyError::MalformedParameters)?;
      let Some(pk_named_curve) = curve_from_oid(named_curve_alg) else {
        return Err(ImportKeyError::UnsupportedNamedCurve);
      };
      if pk_named_curve != named_curve {
        return Err(ImportKeyError::CurveMismatch);
      }
      let encoded_key = pk_info.subject_public_key.raw_bytes();
      if !valid_ec_point_encoding(encoded_key, named_curve)
        || crate::evp::EvpPkey::parse_public_spki(&data).is_none()
      {
        return Err(match named_curve {
          EcNamedCurve::P256 => ImportKeyError::InvalidP256ECSPKIData,
          EcNamedCurve::P384 => ImportKeyError::InvalidP384ECSPKIData,
          EcNamedCurve::P521 => ImportKeyError::InvalidP521ECSPKIData,
        });
      }
      Ok(ImportKeyResult::Ec {
        raw_data: RustRawKeyData::Public(encoded_key.to_vec().into()),
      })
    }
    KeyData::JwkPublicEc { .. } | KeyData::JwkPrivateEc { .. } => {
      import_key_ec_jwk(key_data, named_curve)
    }
    _ => Err(SharedError::UnsupportedFormat.into()),
  }
}

fn import_key_aes(
  key_data: KeyData,
) -> Result<ImportKeyResult, ImportKeyError> {
  Ok(match key_data {
    KeyData::JwkSecret { k } => {
      let data = BASE64_URL_SAFE_FORGIVING
        .decode(k)
        .map_err(|_| ImportKeyError::InvalidKeyData)?;
      ImportKeyResult::Hmac {
        raw_data: RustRawKeyData::Secret(data.into()),
      }
    }
    _ => return Err(SharedError::UnsupportedFormat.into()),
  })
}

fn import_key_hmac(
  key_data: KeyData,
) -> Result<ImportKeyResult, ImportKeyError> {
  Ok(match key_data {
    KeyData::JwkSecret { k } => {
      let data = BASE64_URL_SAFE_FORGIVING
        .decode(k)
        .map_err(|_| ImportKeyError::InvalidKeyData)?;
      ImportKeyResult::Hmac {
        raw_data: RustRawKeyData::Secret(data.into()),
      }
    }
    _ => return Err(SharedError::UnsupportedFormat.into()),
  })
}
