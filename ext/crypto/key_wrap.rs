// Copyright 2018-2026 the Deno authors. MIT license.

//! AES Key Wrap (RFC 3394) through the aws-lc FIPS module.
//!
//! `AES_wrap_key` / `AES_unwrap_key` are the only AES-KW implementation
//! available to the fork: the safe `aws_lc_rs::key_wrap` API only offers
//! AES-128 and AES-256 key encryption keys, while WebCrypto also
//! supports AES-192. This module is the whole unsafe surface for key
//! wrapping; the expanded key schedule is owned by [`AesKeySchedule`]
//! and cleansed on drop.

use std::ffi::c_void;
use std::os::raw::c_uint;
use std::ptr::null;

use aws_lc_sys as sys;

use crate::CryptoError;

/// Owned AES key schedule, cleansed on drop.
struct AesKeySchedule(sys::AES_KEY);

impl AesKeySchedule {
  fn new(key: &[u8], encrypt: bool) -> Result<Self, CryptoError> {
    if !matches!(key.len(), 16 | 24 | 32) {
      return Err(CryptoError::InvalidKeyLength);
    }
    let bits = (key.len() * 8) as c_uint;
    let mut schedule = sys::AES_KEY::default();
    // SAFETY: `key` is 16, 24 or 32 bytes (the only accepted AES key
    // lengths) and `schedule` is a live, writable `AES_KEY`.
    let result = unsafe {
      if encrypt {
        sys::AES_set_encrypt_key(key.as_ptr(), bits, &mut schedule)
      } else {
        sys::AES_set_decrypt_key(key.as_ptr(), bits, &mut schedule)
      }
    };
    if result != 0 {
      cleanse(&mut schedule);
      return Err(CryptoError::EncryptionError);
    }
    Ok(Self(schedule))
  }
}

impl Drop for AesKeySchedule {
  fn drop(&mut self) {
    cleanse(&mut self.0);
  }
}

/// Wipe an expanded key schedule.
fn cleanse(schedule: &mut sys::AES_KEY) {
  // SAFETY: `schedule` is a live, writable `AES_KEY` and the length
  // covers exactly the structure.
  unsafe {
    sys::OPENSSL_cleanse(
      schedule as *mut sys::AES_KEY as *mut c_void,
      std::mem::size_of::<sys::AES_KEY>(),
    )
  };
}

/// RFC 3394 AES key wrap. aws-lc enforces the plaintext length rules
/// (a multiple of 8 bytes, at least 16 bytes).
pub(crate) fn wrap(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
  let schedule = AesKeySchedule::new(key, true)?;
  let out_len = data
    .len()
    .checked_add(8)
    .ok_or(CryptoError::EncryptionError)?;
  let mut out = vec![0u8; out_len];
  // SAFETY: `out` is `data.len() + 8` bytes, the size aws-lc writes on
  // success; a NULL IV selects the RFC 3394 default IV; aws-lc validates
  // `data` before reading it.
  let written = unsafe {
    sys::AES_wrap_key(
      &schedule.0,
      null(),
      out.as_mut_ptr(),
      data.as_ptr(),
      data.len(),
    )
  };
  if written < 0 {
    return Err(CryptoError::EncryptionError);
  }
  out.truncate(written as usize);
  Ok(out)
}

/// RFC 3394 AES key unwrap, including the constant-time IV integrity
/// check performed by aws-lc.
pub(crate) fn unwrap(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
  let schedule = AesKeySchedule::new(key, false)?;
  let out_len = data
    .len()
    .checked_sub(8)
    .ok_or(CryptoError::DecryptionError)?;
  let mut out = vec![0u8; out_len];
  // SAFETY: `out` is `data.len() - 8` bytes, the size aws-lc writes on
  // success; a NULL IV selects the RFC 3394 default IV; aws-lc validates
  // `data` before reading it.
  let written = unsafe {
    sys::AES_unwrap_key(
      &schedule.0,
      null(),
      out.as_mut_ptr(),
      data.as_ptr(),
      data.len(),
    )
  };
  if written < 0 {
    return Err(CryptoError::DecryptionError);
  }
  out.truncate(written as usize);
  Ok(out)
}
