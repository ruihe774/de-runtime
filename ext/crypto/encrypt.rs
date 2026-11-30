// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::cipher::EncryptingKey;
use aws_lc_rs::cipher::EncryptionContext;
use aws_lc_rs::cipher::PaddedBlockEncryptingKey;
use aws_lc_rs::cipher::UnboundCipherKey;
use aws_lc_rs::iv::FixedLength;

use crate::shared::*;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum EncryptError {
  #[class(inherit)]
  #[error(transparent)]
  General(
    #[from]
    #[inherit]
    SharedError,
  ),
  #[class(type)]
  #[error("invalid length")]
  InvalidLength,
  #[class("DOMExceptionOperationError")]
  #[error("invalid key or iv")]
  InvalidKeyOrIv,
  #[class(type)]
  #[error("iv length not equal to 12 or 16")]
  InvalidIvLength,
  #[class("DOMExceptionOperationError")]
  #[error("invalid tag length")]
  InvalidTagLength,
  #[class(type)]
  #[error("invalid counter length. Currently supported 32/64/128 bits")]
  InvalidCounterLength,
  #[class("DOMExceptionOperationError")]
  #[error("tried to encrypt too much data")]
  TooMuchData,
  #[class("DOMExceptionOperationError")]
  #[error("Encryption failed")]
  Failed,
}

pub(crate) fn aes_algorithm(
  length: usize,
) -> Result<&'static aws_lc_rs::cipher::Algorithm, EncryptError> {
  match length {
    128 => Ok(&aws_lc_rs::cipher::AES_128),
    192 => Ok(&aws_lc_rs::cipher::AES_192),
    256 => Ok(&aws_lc_rs::cipher::AES_256),
    _ => Err(EncryptError::InvalidLength),
  }
}

pub(crate) fn encrypt_rsa_oaep(
  key: &RawKeyData,
  hash: ShaHash,
  label: Vec<u8>,
  data: &[u8],
) -> Result<Vec<u8>, EncryptError> {
  let public_key = key.as_rsa_public_key()?;
  let public_key = crate::evp::rsa_public_key(&public_key)
    .ok_or(SharedError::FailedDecodePublicKey)?;
  public_key
    .rsa_oaep_encrypt(hash.into(), &label, data)
    .ok_or(EncryptError::Failed)
}

pub(crate) fn encrypt_aes_cbc(
  key: &RawKeyData,
  length: usize,
  iv: Vec<u8>,
  data: &[u8],
) -> Result<Vec<u8>, EncryptError> {
  let key = key.as_secret_key()?;
  let iv: [u8; 16] = iv
    .as_slice()
    .try_into()
    .map_err(|_| EncryptError::InvalidKeyOrIv)?;
  let unbound = UnboundCipherKey::new(aes_algorithm(length)?, key)
    .map_err(|_| EncryptError::InvalidKeyOrIv)?;
  let cipher = PaddedBlockEncryptingKey::cbc_pkcs7(unbound)
    .map_err(|_| EncryptError::InvalidKeyOrIv)?;
  let mut ciphertext = data.to_vec();
  cipher
    .less_safe_encrypt(
      &mut ciphertext,
      EncryptionContext::Iv128(FixedLength::from(iv)),
    )
    .map_err(|_| EncryptError::Failed)?;
  Ok(ciphertext)
}

pub(crate) fn encrypt_aes_gcm(
  key: &RawKeyData,
  _length: usize,
  tag_length: usize,
  iv: Vec<u8>,
  additional_data: Option<Vec<u8>>,
  data: &[u8],
) -> Result<Vec<u8>, EncryptError> {
  let key = key.as_secret_key()?;
  let additional_data = additional_data.unwrap_or_default();
  // Uniform EVP route: any IV length and any tag length.
  crate::evp::aes_gcm_encrypt(key, &iv, &additional_data, data, tag_length / 8)
    .ok_or(EncryptError::Failed)
}

/// AES-CTR with an arbitrary counter length (1..=128): the low
/// `ctr_length` bits of the counter block increment (wrapping modulo
/// 2^length), the high bits stay fixed. Inputs spanning more than a full
/// counter period are rejected to prevent keystream reuse. The counter
/// blocks are formed here and encrypted in one AES-ECB pass over the safe API.
pub(crate) fn aes_ctr_crypt(
  key: &[u8],
  key_length: usize,
  counter: &[u8],
  ctr_length: usize,
  data: &[u8],
) -> Result<Vec<u8>, EncryptError> {
  if ctr_length == 0 || ctr_length > 128 || counter.len() != 16 {
    return Err(EncryptError::InvalidCounterLength);
  }
  let unbound = UnboundCipherKey::new(aes_algorithm(key_length)?, key)
    .map_err(|_| EncryptError::InvalidKeyOrIv)?;
  let cipher =
    EncryptingKey::ecb(unbound).map_err(|_| EncryptError::InvalidKeyOrIv)?;

  let block_count = data.len().div_ceil(16);
  if ctr_length < 128 && (block_count as u128) > (1u128 << ctr_length) {
    return Err(EncryptError::TooMuchData);
  }
  let mut keystream = Vec::with_capacity(block_count * 16);
  let initial =
    u128::from_be_bytes(counter.try_into().expect("counter is 16 bytes"));
  let low_mask = if ctr_length == 128 {
    u128::MAX
  } else {
    (1u128 << ctr_length) - 1
  };
  let high = initial & !low_mask;
  let mut low = initial & low_mask;
  for _ in 0..block_count {
    keystream.extend_from_slice(&(high | low).to_be_bytes());
    low = low.wrapping_add(1) & low_mask;
  }
  cipher
    .encrypt(&mut keystream)
    .map_err(|_| EncryptError::TooMuchData)?;

  Ok(
    data
      .iter()
      .zip(keystream.iter())
      .map(|(a, b)| a ^ b)
      .collect(),
  )
}

pub(crate) fn encrypt_aes_ctr(
  key: &RawKeyData,
  key_length: usize,
  counter: &[u8],
  ctr_length: usize,
  data: &[u8],
) -> Result<Vec<u8>, EncryptError> {
  let key = key.as_secret_key()?;
  aes_ctr_crypt(key, key_length, counter, ctr_length, data)
}
