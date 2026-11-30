// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::rand::SecureRandom;
use aws_lc_rs::signature::EcdsaKeyPair;
use der::Decode as _;

use crate::shared::*;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
#[class("DOMExceptionOperationError")]
pub enum GenerateKeyError {
  #[class(inherit)]
  #[error(transparent)]
  General(
    #[from]
    #[inherit]
    SharedError,
  ),
  #[error("Bad public exponent")]
  BadPublicExponent,
  #[error("Invalid HMAC key length")]
  InvalidHMACKeyLength,
  #[error("Failed to serialize RSA key")]
  FailedRSAKeySerialization,
  #[error("Invalid AES key length")]
  InvalidAESKeyLength,
  #[error("Failed to generate RSA key")]
  FailedRSAKeyGeneration,
  #[error("Failed to generate EC key")]
  FailedECKeyGeneration,
  #[error("Failed to generate key")]
  FailedKeyGeneration,
  #[error("Unsupported algorithm")]
  UnsupportedAlgorithm,
}

/// Rust-callable view of the RSA keygen path. Returns raw PKCS#1 DER
/// bytes ready to feed [`crate::shared::RawKeyData::Private`].
pub fn generate_rsa(
  modulus_length: u32,
  public_exponent: &[u8],
) -> Result<Vec<u8>, GenerateKeyError> {
  generate_key_rsa(modulus_length, public_exponent)
}

/// Rust-callable EC keygen.
pub fn generate_ec(
  named_curve: EcNamedCurve,
) -> Result<Vec<u8>, GenerateKeyError> {
  generate_key_ec(named_curve)
}

/// Rust-callable AES keygen.
pub fn generate_aes(length: usize) -> Result<Vec<u8>, GenerateKeyError> {
  generate_key_aes(length)
}

/// Rust-callable HMAC keygen.
pub fn generate_hmac(
  hash: ShaHash,
  length: Option<usize>,
) -> Result<Vec<u8>, GenerateKeyError> {
  generate_key_hmac(hash, length)
}

fn generate_key_rsa(
  modulus_length: u32,
  public_exponent: &[u8],
) -> Result<Vec<u8>, GenerateKeyError> {
  // Allowlist for RSA public exponents (3 and 65537), ignoring any
  // leading zero bytes in the big-endian encoding.
  let exponent = public_exponent
    .iter()
    .skip_while(|&&b| b == 0)
    .copied()
    .collect::<Vec<u8>>();
  if exponent != [3] && exponent != [1, 0, 1] {
    return Err(GenerateKeyError::BadPublicExponent);
  }

  // Arbitrary modulus lengths/exponents go through the EVP keygen
  // helper; the generated PKCS#8 is unwrapped to the PKCS#1 form the
  // rest of the crate stores.
  let key = crate::evp::rsa_generate_key(modulus_length, &exponent)
    .ok_or(GenerateKeyError::FailedRSAKeyGeneration)?;
  let pkcs8 = key
    .marshal_private_pkcs8()
    .ok_or(GenerateKeyError::FailedRSAKeySerialization)?;
  let pk_info = crate::formats::PrivateKeyInfoRef::from_der(&pkcs8)
    .map_err(|_| GenerateKeyError::FailedRSAKeySerialization)?;
  Ok(pk_info.private_key.as_bytes().to_vec())
}

fn generate_key_ec(
  named_curve: EcNamedCurve,
) -> Result<Vec<u8>, GenerateKeyError> {
  let rng = aws_lc_rs::rand::SystemRandom::new();

  let pkcs8 =
    EcdsaKeyPair::generate_pkcs8(named_curve.signing_algorithm(), &rng)
      .map_err(|_| GenerateKeyError::FailedECKeyGeneration)?;

  Ok(pkcs8.as_ref().to_vec())
}

fn generate_key_aes(length: usize) -> Result<Vec<u8>, GenerateKeyError> {
  if !length.is_multiple_of(8) || length > 256 {
    return Err(GenerateKeyError::InvalidAESKeyLength);
  }

  let mut key = vec![0u8; length / 8];
  let rng = aws_lc_rs::rand::SystemRandom::new();
  rng
    .fill(&mut key)
    .map_err(|_| GenerateKeyError::FailedKeyGeneration)?;

  Ok(key)
}

fn generate_key_hmac(
  hash: ShaHash,
  length: Option<usize>,
) -> Result<Vec<u8>, GenerateKeyError> {
  // Default key length (in bytes) is the hash's block size.
  let default_block_len = match hash {
    ShaHash::Sha1 => aws_lc_rs::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY
      .digest_algorithm()
      .block_len(),
    ShaHash::Sha256 => {
      aws_lc_rs::hmac::HMAC_SHA256.digest_algorithm().block_len()
    }
    ShaHash::Sha384 => {
      aws_lc_rs::hmac::HMAC_SHA384.digest_algorithm().block_len()
    }
    ShaHash::Sha512 => {
      aws_lc_rs::hmac::HMAC_SHA512.digest_algorithm().block_len()
    }
  };

  let length = if let Some(length) = length {
    if length % 8 != 0 {
      return Err(GenerateKeyError::InvalidHMACKeyLength);
    }

    let length = length / 8;
    if length > aws_lc_rs::digest::MAX_BLOCK_LEN {
      return Err(GenerateKeyError::InvalidHMACKeyLength);
    }

    length
  } else {
    default_block_len
  };

  let rng = aws_lc_rs::rand::SystemRandom::new();
  let mut key = vec![0u8; length];
  rng
    .fill(&mut key)
    .map_err(|_| GenerateKeyError::FailedKeyGeneration)?;

  Ok(key)
}
