// Copyright 2018-2026 the Deno authors. MIT license.

//! Centralised `aws-lc-sys` EVP surface.
//!
//! The settled stage-3 decisions confine unsafe sys use to three helpers:
//! AES-GCM (non-12-byte IVs and non-default tag lengths), ECDSA
//! `EVP_DigestSign`/`EVP_DigestVerify` (any curve x any hash), and RSA
//! `EVP_PKEY` parsing/key generation (sub-2048-bit keys and supported
//! keygen sizes/exponents, plus the RSA operations that must run on such
//! keys). All raw pointers are owned by the RAII wrappers below; call
//! sites outside this module stay in safe Rust.

use std::ffi::c_int;
use std::ffi::c_void;
use std::mem::MaybeUninit;
use std::ptr::null_mut;

use aws_lc_sys as sys;

use crate::formats;
use crate::key::CryptoHash;

fn md_for_hash(hash: CryptoHash) -> *const sys::EVP_MD {
  // SAFETY: these return static EVP_MD objects.
  unsafe {
    match hash {
      CryptoHash::Sha1 => sys::EVP_sha1(),
      CryptoHash::Sha256 => sys::EVP_sha256(),
      CryptoHash::Sha384 => sys::EVP_sha384(),
      CryptoHash::Sha512 => sys::EVP_sha512(),
    }
  }
}

/// Owned `EVP_PKEY`.
pub struct EvpPkey(*mut sys::EVP_PKEY);

impl Drop for EvpPkey {
  fn drop(&mut self) {
    // SAFETY: the pointer was created by an EVP parse/keygen function
    // and is owned uniquely by this wrapper.
    unsafe { sys::EVP_PKEY_free(self.0) }
  }
}

struct Cbs(sys::CBS);

impl Cbs {
  fn new(data: &[u8]) -> Self {
    let mut cbs = MaybeUninit::<sys::CBS>::uninit();
    // SAFETY: the CBS borrows `data` for the duration of the parse calls.
    let cbs = unsafe {
      sys::CBS_init(cbs.as_mut_ptr(), data.as_ptr(), data.len());
      cbs.assume_init()
    };
    Self(cbs)
  }
  fn is_exhausted(&self) -> bool {
    // SAFETY: the CBS is initialised.
    unsafe { sys::CBS_len(&self.0) == 0 }
  }
}

struct Cbb(sys::CBB);

impl Drop for Cbb {
  fn drop(&mut self) {
    // SAFETY: the CBB was initialised with CBB_init.
    unsafe { sys::CBB_cleanup(&mut self.0) }
  }
}

impl Cbb {
  fn new() -> Option<Self> {
    let mut cbb = MaybeUninit::<sys::CBB>::uninit();
    // SAFETY: initialising an empty CBB.
    let ok = unsafe { sys::CBB_init(cbb.as_mut_ptr(), 0) };
    if ok != 1 {
      return None;
    }
    // SAFETY: CBB_init succeeded.
    Some(Self(unsafe { cbb.assume_init() }))
  }
  fn finish(mut self) -> Option<Vec<u8>> {
    let mut out_data: *mut u8 = null_mut();
    let mut out_len: usize = 0;
    // SAFETY: the CBB is initialised; on success `out_data` points to its
    // (OPENSSL-malloc'd) buffer, which we copy and free below.
    let ok =
      unsafe { sys::CBB_finish(&mut self.0, &mut out_data, &mut out_len) };
    if ok != 1 || out_data.is_null() {
      return None;
    }
    // SAFETY: `out_data` holds `out_len` marshalled bytes.
    let bytes =
      unsafe { std::slice::from_raw_parts(out_data, out_len).to_vec() };
    // SAFETY: freeing the buffer handed out by CBB_finish.
    unsafe { sys::OPENSSL_free(out_data as *mut c_void) };
    Some(bytes)
  }
}

/// Owned `EVP_MD_CTX`.
struct EvpMdCtx(*mut sys::EVP_MD_CTX);

impl EvpMdCtx {
  fn new() -> Option<Self> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::EVP_MD_CTX_new() };
    if ctx.is_null() { None } else { Some(Self(ctx)) }
  }
}

impl Drop for EvpMdCtx {
  fn drop(&mut self) {
    // SAFETY: uniquely owned context.
    unsafe { sys::EVP_MD_CTX_free(self.0) }
  }
}

/// Owned `EVP_PKEY_CTX`.
struct EvpPkeyCtx(*mut sys::EVP_PKEY_CTX);

impl EvpPkeyCtx {
  fn new_id(id: c_int) -> Option<Self> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::EVP_PKEY_CTX_new_id(id, null_mut()) };
    if ctx.is_null() { None } else { Some(Self(ctx)) }
  }
  fn from_pkey(pkey: &EvpPkey) -> Option<Self> {
    // SAFETY: EVP_PKEY_CTX_new takes a reference on the key.
    let ctx = unsafe { sys::EVP_PKEY_CTX_new(pkey.0, null_mut()) };
    if ctx.is_null() { None } else { Some(Self(ctx)) }
  }
}

impl Drop for EvpPkeyCtx {
  fn drop(&mut self) {
    // SAFETY: uniquely owned context.
    unsafe { sys::EVP_PKEY_CTX_free(self.0) }
  }
}

/// Owned `EVP_CIPHER_CTX`.
struct EvpCipherCtx(*mut sys::EVP_CIPHER_CTX);

impl EvpCipherCtx {
  fn new() -> Option<Self> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::EVP_CIPHER_CTX_new() };
    if ctx.is_null() { None } else { Some(Self(ctx)) }
  }
}

impl Drop for EvpCipherCtx {
  fn drop(&mut self) {
    // SAFETY: uniquely owned context.
    unsafe { sys::EVP_CIPHER_CTX_free(self.0) }
  }
}

impl EvpPkey {
  pub fn parse_private_pkcs8(data: &[u8]) -> Option<Self> {
    let mut cbs = Cbs::new(data);
    // SAFETY: on success the returned key is owned by us; the CBS must
    // be fully consumed for the input to be a single document.
    let pkey = unsafe { sys::EVP_parse_private_key(&mut cbs.0) };
    if pkey.is_null() || !cbs.is_exhausted() {
      if !pkey.is_null() {
        // SAFETY: discarding an unconsumed/trailing-data key.
        unsafe { sys::EVP_PKEY_free(pkey) };
      }
      return None;
    }
    Some(Self(pkey))
  }

  pub fn parse_public_spki(data: &[u8]) -> Option<Self> {
    let mut cbs = Cbs::new(data);
    // SAFETY: as for parse_private_pkcs8.
    let pkey = unsafe { sys::EVP_parse_public_key(&mut cbs.0) };
    if pkey.is_null() || !cbs.is_exhausted() {
      if !pkey.is_null() {
        // SAFETY: discarding an unconsumed/trailing-data key.
        unsafe { sys::EVP_PKEY_free(pkey) };
      }
      return None;
    }
    Some(Self(pkey))
  }

  pub fn marshal_private_pkcs8(&self) -> Option<Vec<u8>> {
    let mut cbb = Cbb::new()?;
    // SAFETY: marshals this key into the initialised CBB.
    if unsafe { sys::EVP_marshal_private_key(&mut cbb.0, self.0) } != 1 {
      return None;
    }
    cbb.finish()
  }

  pub fn marshal_public_spki(&self) -> Option<Vec<u8>> {
    let mut cbb = Cbb::new()?;
    // SAFETY: marshals this key into the initialised CBB.
    if unsafe { sys::EVP_marshal_public_key(&mut cbb.0, self.0) } != 1 {
      return None;
    }
    cbb.finish()
  }

  pub fn id(&self) -> c_int {
    // SAFETY: the key is live.
    unsafe { sys::EVP_PKEY_id(self.0) }
  }

  fn size(&self) -> Option<usize> {
    // SAFETY: the key is live.
    let size = unsafe { sys::EVP_PKEY_size(self.0) };
    usize::try_from(size).ok()
  }

  /// Digest-sign `data` with this (private) key. `configure` may set
  /// padding options on the borrowed `EVP_PKEY_CTX` written back by
  /// `EVP_DigestSignInit` (owned by the MD context, never freed here).
  fn digest_sign(
    &self,
    hash: CryptoHash,
    data: &[u8],
    configure: impl FnOnce(*mut sys::EVP_PKEY_CTX) -> bool,
  ) -> Option<Vec<u8>> {
    let ctx = EvpMdCtx::new()?;
    let mut pctx: *mut sys::EVP_PKEY_CTX = null_mut();
    // SAFETY: the context and key are live; `pctx` borrows the MD
    // context's internal PKEY_CTX, which must be configured before the
    // one-shot sign below.
    if unsafe {
      sys::EVP_DigestSignInit(
        ctx.0,
        &mut pctx,
        md_for_hash(hash),
        null_mut(),
        self.0,
      )
    } != 1
      || pctx.is_null()
      || !configure(pctx)
    {
      return None;
    }
    let mut sig = vec![0u8; self.size()?];
    let mut sig_len = sig.len();
    // SAFETY: one-shot sign into a buffer sized by EVP_PKEY_size.
    if unsafe {
      sys::EVP_DigestSign(
        ctx.0,
        sig.as_mut_ptr(),
        &mut sig_len,
        data.as_ptr(),
        data.len(),
      )
    } != 1
    {
      return None;
    }
    sig.truncate(sig_len);
    Some(sig)
  }

  fn digest_verify(
    &self,
    hash: CryptoHash,
    signature: &[u8],
    data: &[u8],
    configure: impl FnOnce(*mut sys::EVP_PKEY_CTX) -> bool,
  ) -> bool {
    let Some(ctx) = EvpMdCtx::new() else {
      return false;
    };
    let mut pctx: *mut sys::EVP_PKEY_CTX = null_mut();
    // SAFETY: as for digest_sign.
    if unsafe {
      sys::EVP_DigestVerifyInit(
        ctx.0,
        &mut pctx,
        md_for_hash(hash),
        null_mut(),
        self.0,
      )
    } != 1
      || pctx.is_null()
      || !configure(pctx)
    {
      return false;
    }
    // SAFETY: one-shot verify; 1 means valid, anything else invalid.
    unsafe {
      sys::EVP_DigestVerify(
        ctx.0,
        signature.as_ptr(),
        signature.len(),
        data.as_ptr(),
        data.len(),
      ) == 1
    }
  }

  /// ECDSA sign: returns the DER (ECDSA-Sig-Value) signature.
  pub fn ecdsa_sign(&self, hash: CryptoHash, data: &[u8]) -> Option<Vec<u8>> {
    self.digest_sign(hash, data, |_| true)
  }

  /// ECDSA verify against a DER signature.
  pub fn ecdsa_verify(
    &self,
    hash: CryptoHash,
    signature_der: &[u8],
    data: &[u8],
  ) -> bool {
    self.digest_verify(hash, signature_der, data, |_| true)
  }

  /// RSA sign with PKCS#1 v1.5 or PSS padding (`salt_len` for PSS).
  pub fn rsa_sign(
    &self,
    hash: CryptoHash,
    pss_salt_len: Option<usize>,
    data: &[u8],
  ) -> Option<Vec<u8>> {
    let md = md_for_hash(hash);
    self.digest_sign(hash, data, move |pctx| {
      // SAFETY: `pctx` is the live context from DigestSignInit.
      unsafe {
        match pss_salt_len {
          None => {
            sys::EVP_PKEY_CTX_set_rsa_padding(pctx, sys::RSA_PKCS1_PADDING) == 1
          }
          Some(salt_len) => {
            let Ok(salt_len) = c_int::try_from(salt_len) else {
              return false;
            };
            sys::EVP_PKEY_CTX_set_rsa_padding(pctx, sys::RSA_PKCS1_PSS_PADDING)
              == 1
              && sys::EVP_PKEY_CTX_set_rsa_pss_saltlen(pctx, salt_len) == 1
              && sys::EVP_PKEY_CTX_set_rsa_mgf1_md(pctx, md) == 1
          }
        }
      }
    })
  }

  /// RSA verify with PKCS#1 v1.5 or PSS padding.
  pub fn rsa_verify(
    &self,
    hash: CryptoHash,
    pss_salt_len: Option<usize>,
    signature: &[u8],
    data: &[u8],
  ) -> bool {
    let md = md_for_hash(hash);
    self.digest_verify(hash, signature, data, move |pctx| {
      // SAFETY: `pctx` is the live context from DigestVerifyInit.
      unsafe {
        match pss_salt_len {
          None => {
            sys::EVP_PKEY_CTX_set_rsa_padding(pctx, sys::RSA_PKCS1_PADDING) == 1
          }
          Some(salt_len) => {
            let Ok(salt_len) = c_int::try_from(salt_len) else {
              return false;
            };
            sys::EVP_PKEY_CTX_set_rsa_padding(pctx, sys::RSA_PKCS1_PSS_PADDING)
              == 1
              && sys::EVP_PKEY_CTX_set_rsa_pss_saltlen(pctx, salt_len) == 1
              && sys::EVP_PKEY_CTX_set_rsa_mgf1_md(pctx, md) == 1
          }
        }
      }
    })
  }

  fn oaep_ctx(
    &self,
    hash: CryptoHash,
    label: &[u8],
    encrypt: bool,
  ) -> Option<EvpPkeyCtx> {
    let ctx = EvpPkeyCtx::from_pkey(self)?;
    let md = md_for_hash(hash);
    // SAFETY: configuring the fresh context for OAEP with `hash` as both
    // the OAEP and MGF1 digest, as WebCrypto requires.
    let ok = unsafe {
      (if encrypt {
        sys::EVP_PKEY_encrypt_init(ctx.0)
      } else {
        sys::EVP_PKEY_decrypt_init(ctx.0)
      }) == 1
        && sys::EVP_PKEY_CTX_set_rsa_padding(ctx.0, sys::RSA_PKCS1_OAEP_PADDING)
          == 1
        && sys::EVP_PKEY_CTX_set_rsa_oaep_md(ctx.0, md) == 1
        && sys::EVP_PKEY_CTX_set_rsa_mgf1_md(ctx.0, md) == 1
    };
    if !ok {
      return None;
    }
    if !label.is_empty() {
      // SAFETY: the label must be OPENSSL-malloc'd because
      // set0_rsa_oaep_label takes ownership of it on success.
      let label_ptr = unsafe { sys::OPENSSL_malloc(label.len()) };
      if label_ptr.is_null() {
        return None;
      }
      // SAFETY: copying the label into the fresh allocation.
      unsafe {
        std::ptr::copy_nonoverlapping(
          label.as_ptr(),
          label_ptr as *mut u8,
          label.len(),
        );
      }
      // SAFETY: on success the context owns `label_ptr`.
      if unsafe {
        sys::EVP_PKEY_CTX_set0_rsa_oaep_label(
          ctx.0,
          label_ptr as *mut u8,
          label.len(),
        )
      } != 1
      {
        // SAFETY: ownership was not taken; free our allocation.
        unsafe { sys::OPENSSL_free(label_ptr) };
        return None;
      }
    }
    Some(ctx)
  }

  pub fn rsa_oaep_encrypt(
    &self,
    hash: CryptoHash,
    label: &[u8],
    data: &[u8],
  ) -> Option<Vec<u8>> {
    let ctx = self.oaep_ctx(hash, label, true)?;
    let mut out_len: usize = 0;
    // SAFETY: size query with a null output buffer.
    if unsafe {
      sys::EVP_PKEY_encrypt(
        ctx.0,
        null_mut(),
        &mut out_len,
        data.as_ptr(),
        data.len(),
      )
    } != 1
    {
      return None;
    }
    let mut out = vec![0u8; out_len];
    // SAFETY: encrypting into the sized buffer.
    if unsafe {
      sys::EVP_PKEY_encrypt(
        ctx.0,
        out.as_mut_ptr(),
        &mut out_len,
        data.as_ptr(),
        data.len(),
      )
    } != 1
    {
      return None;
    }
    out.truncate(out_len);
    Some(out)
  }

  pub fn rsa_oaep_decrypt(
    &self,
    hash: CryptoHash,
    label: &[u8],
    data: &[u8],
  ) -> Option<Vec<u8>> {
    let ctx = self.oaep_ctx(hash, label, false)?;
    let mut out_len: usize = 0;
    // SAFETY: size query with a null output buffer.
    if unsafe {
      sys::EVP_PKEY_decrypt(
        ctx.0,
        null_mut(),
        &mut out_len,
        data.as_ptr(),
        data.len(),
      )
    } != 1
    {
      return None;
    }
    let mut out = vec![0u8; out_len];
    // SAFETY: decrypting into the sized buffer.
    if unsafe {
      sys::EVP_PKEY_decrypt(
        ctx.0,
        out.as_mut_ptr(),
        &mut out_len,
        data.as_ptr(),
        data.len(),
      )
    } != 1
    {
      return None;
    }
    out.truncate(out_len);
    Some(out)
  }
}

/// Parse an RSA private key stored as PKCS#1, via a PKCS#8 wrapper.
pub fn rsa_private_key(pkcs1: &[u8]) -> Option<EvpPkey> {
  let pkcs8 = formats::rsa_pkcs1_to_pkcs8(pkcs1).ok()?;
  let key = EvpPkey::parse_private_pkcs8(&pkcs8)?;
  if key.id() == sys::EVP_PKEY_RSA {
    Some(key)
  } else {
    None
  }
}

/// Parse an RSA public key stored as PKCS#1, via an SPKI wrapper.
pub fn rsa_public_key(pkcs1: &[u8]) -> Option<EvpPkey> {
  let spki = formats::rsa_pkcs1_to_spki(pkcs1).ok()?;
  let key = EvpPkey::parse_public_spki(&spki)?;
  if key.id() == sys::EVP_PKEY_RSA {
    Some(key)
  } else {
    None
  }
}

/// Parse an EC private key stored as PKCS#8.
pub fn ec_private_key(pkcs8: &[u8]) -> Option<EvpPkey> {
  let key = EvpPkey::parse_private_pkcs8(pkcs8)?;
  if key.id() == sys::EVP_PKEY_EC {
    Some(key)
  } else {
    None
  }
}

/// Parse an EC public point via an SPKI wrapper for `curve_oid`.
pub fn ec_public_key(
  curve_oid: der::asn1::ObjectIdentifier,
  point: &[u8],
) -> Option<EvpPkey> {
  let spki = formats::ec_point_to_spki(curve_oid, point).ok()?;
  let key = EvpPkey::parse_public_spki(&spki)?;
  if key.id() == sys::EVP_PKEY_EC {
    Some(key)
  } else {
    None
  }
}

/// Normalise an EC point (possibly compressed) to its uncompressed
/// form, validating it through aws-lc in the process.
pub fn ec_public_point(
  curve_oid: der::asn1::ObjectIdentifier,
  point: &[u8],
) -> Option<Vec<u8>> {
  let key = ec_public_key(curve_oid, point)?;
  let spki = key.marshal_public_spki()?;
  let parsed = formats::parse_spki(&spki).ok()?;
  Some(parsed.subject_public_key.raw_bytes().to_vec())
}

/// RSA key generation beyond the safe API's fixed sizes and default
/// exponent. Modulus lengths must be multiples of 128 so AWS-LC does
/// not silently round down. Returns the key as an `EvpPkey`.
pub fn rsa_generate_key(
  modulus_length: u32,
  public_exponent: &[u8],
) -> Option<EvpPkey> {
  // WebCrypto RSA Generate Key requires the requested modulus length and
  // maps generation failures to OperationError. Reject sizes AWS-LC would
  // round down rather than return a weaker key with incorrect metadata.
  if !modulus_length.is_multiple_of(128) {
    return None;
  }
  let ctx = EvpPkeyCtx::new_id(sys::EVP_PKEY_RSA)?;
  // SAFETY: configuring the fresh keygen context.
  if unsafe { sys::EVP_PKEY_keygen_init(ctx.0) } != 1 {
    return None;
  }
  let bits = c_int::try_from(modulus_length).ok()?;
  // SAFETY: as above.
  if unsafe { sys::EVP_PKEY_CTX_set_rsa_keygen_bits(ctx.0, bits) } != 1 {
    return None;
  }
  // SAFETY: BN_bin2bn allocates a BIGNUM we own until
  // set_rsa_keygen_pubexp takes ownership of it on success.
  let bn = unsafe {
    sys::BN_bin2bn(public_exponent.as_ptr(), public_exponent.len(), null_mut())
  };
  if bn.is_null() {
    return None;
  }
  // SAFETY: on success the context owns `bn`.
  if unsafe { sys::EVP_PKEY_CTX_set_rsa_keygen_pubexp(ctx.0, bn) } != 1 {
    // SAFETY: ownership was not taken; free our BIGNUM.
    unsafe { sys::BN_free(bn) };
    return None;
  }
  let mut pkey: *mut sys::EVP_PKEY = null_mut();
  // SAFETY: generating the key into a fresh EVP_PKEY.
  if unsafe { sys::EVP_PKEY_keygen(ctx.0, &mut pkey) } != 1 || pkey.is_null() {
    return None;
  }
  Some(EvpPkey(pkey))
}

fn gcm_cipher(key_len: usize) -> Option<*const sys::EVP_CIPHER> {
  // SAFETY: these return static EVP_CIPHER objects.
  unsafe {
    Some(match key_len {
      16 => sys::EVP_aes_128_gcm(),
      24 => sys::EVP_aes_192_gcm(),
      32 => sys::EVP_aes_256_gcm(),
      _ => return None,
    })
  }
}

/// AES-GCM encrypt through EVP (any IV length, truncated tags). Returns
/// ciphertext followed by the `tag_len`-byte tag.
pub fn aes_gcm_encrypt(
  key: &[u8],
  iv: &[u8],
  additional_data: &[u8],
  data: &[u8],
  tag_len: usize,
) -> Option<Vec<u8>> {
  let ctx = EvpCipherCtx::new()?;
  let cipher = gcm_cipher(key.len())?;
  let iv_len = c_int::try_from(iv.len()).ok()?;
  // SAFETY: initialising the context, setting the IV length before
  // supplying the key/IV, then feeding AAD and plaintext.
  let ok = unsafe {
    sys::EVP_EncryptInit_ex(ctx.0, cipher, null_mut(), null_mut(), null_mut())
      == 1
      && sys::EVP_CIPHER_CTX_ctrl(
        ctx.0,
        sys::EVP_CTRL_GCM_SET_IVLEN,
        iv_len,
        null_mut(),
      ) == 1
      && sys::EVP_EncryptInit_ex(
        ctx.0,
        null_mut(),
        null_mut(),
        key.as_ptr(),
        iv.as_ptr(),
      ) == 1
  };
  if !ok {
    return None;
  }
  let mut out = vec![0u8; data.len()];
  let mut written: c_int = 0;
  if !additional_data.is_empty() {
    let mut aad_len: c_int = 0;
    // SAFETY: AAD update with a null output pointer.
    if unsafe {
      sys::EVP_EncryptUpdate(
        ctx.0,
        null_mut(),
        &mut aad_len,
        additional_data.as_ptr(),
        c_int::try_from(additional_data.len()).ok()?,
      )
    } != 1
    {
      return None;
    }
  }
  // SAFETY: encrypting into the same-length buffer.
  if unsafe {
    sys::EVP_EncryptUpdate(
      ctx.0,
      out.as_mut_ptr(),
      &mut written,
      data.as_ptr(),
      c_int::try_from(data.len()).ok()?,
    )
  } != 1
  {
    return None;
  }
  let mut final_len: c_int = 0;
  // SAFETY: finalising; GCM produces no extra bytes.
  if unsafe {
    sys::EVP_EncryptFinal_ex(
      ctx.0,
      out.as_mut_ptr().add(written as usize),
      &mut final_len,
    )
  } != 1
  {
    return None;
  }
  out.truncate((written + final_len) as usize);
  let mut tag = vec![0u8; tag_len];
  // SAFETY: fetching the (possibly truncated) tag.
  if unsafe {
    sys::EVP_CIPHER_CTX_ctrl(
      ctx.0,
      sys::EVP_CTRL_GCM_GET_TAG,
      c_int::try_from(tag_len).ok()?,
      tag.as_mut_ptr() as *mut c_void,
    )
  } != 1
  {
    return None;
  }
  out.extend_from_slice(&tag);
  Some(out)
}

/// AES-GCM decrypt through EVP. `data` is ciphertext followed by the
/// `tag_len`-byte tag.
pub fn aes_gcm_decrypt(
  key: &[u8],
  iv: &[u8],
  additional_data: &[u8],
  data: &[u8],
  tag_len: usize,
) -> Option<Vec<u8>> {
  if data.len() < tag_len {
    return None;
  }
  let (ciphertext, tag) = data.split_at(data.len() - tag_len);
  let ctx = EvpCipherCtx::new()?;
  let cipher = gcm_cipher(key.len())?;
  let iv_len = c_int::try_from(iv.len()).ok()?;
  // SAFETY: as for encrypt, in decrypt mode.
  let ok = unsafe {
    sys::EVP_DecryptInit_ex(ctx.0, cipher, null_mut(), null_mut(), null_mut())
      == 1
      && sys::EVP_CIPHER_CTX_ctrl(
        ctx.0,
        sys::EVP_CTRL_GCM_SET_IVLEN,
        iv_len,
        null_mut(),
      ) == 1
      && sys::EVP_DecryptInit_ex(
        ctx.0,
        null_mut(),
        null_mut(),
        key.as_ptr(),
        iv.as_ptr(),
      ) == 1
  };
  if !ok {
    return None;
  }
  if !additional_data.is_empty() {
    let mut aad_len: c_int = 0;
    // SAFETY: AAD update with a null output pointer.
    if unsafe {
      sys::EVP_DecryptUpdate(
        ctx.0,
        null_mut(),
        &mut aad_len,
        additional_data.as_ptr(),
        c_int::try_from(additional_data.len()).ok()?,
      )
    } != 1
    {
      return None;
    }
  }
  let mut out = vec![0u8; ciphertext.len()];
  let mut written: c_int = 0;
  // SAFETY: decrypting into the same-length buffer.
  if unsafe {
    sys::EVP_DecryptUpdate(
      ctx.0,
      out.as_mut_ptr(),
      &mut written,
      ciphertext.as_ptr(),
      c_int::try_from(ciphertext.len()).ok()?,
    )
  } != 1
  {
    return None;
  }
  // SAFETY: supplying the expected tag before finalising; the tag is
  // const in the sys signature only in name, EVP copies it.
  if unsafe {
    sys::EVP_CIPHER_CTX_ctrl(
      ctx.0,
      sys::EVP_CTRL_GCM_SET_TAG,
      c_int::try_from(tag_len).ok()?,
      tag.as_ptr() as *mut c_void,
    )
  } != 1
  {
    return None;
  }
  let mut final_len: c_int = 0;
  // SAFETY: finalising verifies the tag; failure rejects tampering.
  if unsafe {
    sys::EVP_DecryptFinal_ex(
      ctx.0,
      out.as_mut_ptr().add(written as usize),
      &mut final_len,
    )
  } != 1
  {
    return None;
  }
  out.truncate((written + final_len) as usize);
  Some(out)
}
