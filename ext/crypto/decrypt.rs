// Copyright 2018-2026 the Deno authors. MIT license.

use aws_lc_rs::cipher::DecryptionContext;
use aws_lc_rs::cipher::PaddedBlockDecryptingKey;
use aws_lc_rs::cipher::UnboundCipherKey;
use aws_lc_rs::iv::FixedLength;

use crate::encrypt::aes_algorithm;
use crate::encrypt::aes_ctr_crypt;
use crate::shared::*;

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum DecryptError {
  #[class(inherit)]
  #[error(transparent)]
  General(
    #[from]
    #[inherit]
    SharedError,
  ),
  #[class("DOMExceptionOperationError")]
  #[error("Decryption failed")]
  Failed,
  #[class(type)]
  #[error("invalid length")]
  InvalidLength,
  #[class(type)]
  #[error("invalid counter length")]
  InvalidCounterLength,
  #[class(type)]
  #[error("invalid tag length")]
  InvalidTagLength,
  #[class("DOMExceptionOperationError")]
  #[error("invalid key or iv")]
  InvalidKeyOrIv,
  #[class("DOMExceptionOperationError")]
  #[error("tried to decrypt too much data")]
  TooMuchData,
  #[class(type)]
  #[error("invalid iv length")]
  InvalidIvLength,
}

pub(crate) fn decrypt_rsa_oaep(
  key: &RawKeyData,
  hash: ShaHash,
  label: Vec<u8>,
  data: &[u8],
) -> Result<Vec<u8>, DecryptError> {
  let key = key.as_rsa_private_key()?;
  let private_key = crate::evp::rsa_private_key(key)
    .ok_or(SharedError::FailedDecodePrivateKey)?;
  private_key
    .rsa_oaep_decrypt(hash.into(), &label, data)
    .ok_or(DecryptError::Failed)
}

pub(crate) fn decrypt_aes_cbc(
  key: &RawKeyData,
  length: usize,
  iv: Vec<u8>,
  data: &[u8],
) -> Result<Vec<u8>, DecryptError> {
  let key = key.as_secret_key()?;
  let iv: [u8; 16] = iv
    .as_slice()
    .try_into()
    .map_err(|_| DecryptError::InvalidKeyOrIv)?;
  let algorithm =
    aes_algorithm(length).map_err(|_| DecryptError::InvalidLength)?;
  let unbound = UnboundCipherKey::new(algorithm, key)
    .map_err(|_| DecryptError::InvalidKeyOrIv)?;
  let cipher = PaddedBlockDecryptingKey::cbc_pkcs7(unbound)
    .map_err(|_| DecryptError::InvalidKeyOrIv)?;
  let mut plaintext = data.to_vec();
  let plaintext = cipher
    .decrypt(
      &mut plaintext,
      DecryptionContext::Iv128(FixedLength::from(iv)),
    )
    .map_err(|_| DecryptError::Failed)?;
  Ok(plaintext.to_vec())
}

pub(crate) fn decrypt_aes_ctr(
  key: &RawKeyData,
  key_length: usize,
  counter: &[u8],
  ctr_length: usize,
  data: &[u8],
) -> Result<Vec<u8>, DecryptError> {
  let key = key.as_secret_key()?;
  aes_ctr_crypt(key, key_length, counter, ctr_length, data).map_err(|e| match e
  {
    crate::encrypt::EncryptError::InvalidCounterLength => {
      DecryptError::InvalidCounterLength
    }
    crate::encrypt::EncryptError::InvalidLength => DecryptError::InvalidLength,
    crate::encrypt::EncryptError::TooMuchData => DecryptError::TooMuchData,
    _ => DecryptError::Failed,
  })
}

pub(crate) fn decrypt_aes_gcm(
  key: &RawKeyData,
  _length: usize,
  tag_length: usize,
  iv: Vec<u8>,
  additional_data: Option<Vec<u8>>,
  data: &[u8],
) -> Result<Vec<u8>, DecryptError> {
  let key = key.as_secret_key()?;
  let additional_data = additional_data.unwrap_or_default();
  // Uniform EVP route: any IV length and any tag length (this removes
  // the former `tag_length != 128` rejection, which was a live bug).
  crate::evp::aes_gcm_decrypt(key, &iv, &additional_data, data, tag_length / 8)
    .ok_or(DecryptError::Failed)
}
