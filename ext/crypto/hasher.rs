// Copyright 2018-2026 the Deno authors. MIT license.

//! `Deno.x.crypto.CryptoHasher`: a streaming hash or HMAC over `aws-lc-sys`
//! (`EVP_MD_CTX` / `HMAC_CTX`), as a cppgc-wrapped Rust object.
//!
//! - A plain hasher (an `EVP_MD_CTX`) is reset to its initial state by
//!   `digest()` and can be reused.
//! - An HMAC hasher is consumed by `digest()`: the `HMAC_CTX`, which holds
//!   key-derived pad states, is cleansed and freed right away instead of
//!   waiting for the garbage collector, and every later `update`, `copy` and
//!   `digest` throws. `algorithm` and `byteLength` live outside the context
//!   and keep working.
//! - `digest(hashInto)` checks the size of `hashInto` before it finalizes, so
//!   a failed call neither consumes an HMAC nor loses a plain hasher's state.

use std::cell::RefCell;
use std::ffi::CStr;
use std::ptr::null_mut;

use aws_lc_sys as sys;
use deno_core::GarbageCollected;
use deno_core::op2;
use deno_core::v8;
use deno_error::JsErrorBox;

/// `EVP_MAX_MD_SIZE`: the largest digest (and the largest XOF default) here.
const MAX_OUTPUT: usize = 64;

#[derive(Clone, Copy)]
struct Algorithm {
  name: &'static str,
  md: unsafe extern "C" fn() -> *const sys::EVP_MD,
  /// The default output length of an XOF, which has no fixed digest size.
  xof_len: Option<usize>,
  /// Whether `HMAC_Init_ex` accepts the digest (aws-lc's HMAC allow-list
  /// leaves out RIPEMD-160 and BLAKE2b, and XOFs have no HMAC).
  hmac: bool,
}

impl Algorithm {
  fn output_len(&self) -> usize {
    match self.xof_len {
      Some(len) => len,
      // SAFETY: `md` returns a static `EVP_MD`.
      None => unsafe { sys::EVP_MD_size((self.md)()) },
    }
  }
}

macro_rules! algo {
  ($name:literal, $md:ident) => {
    Algorithm {
      name: $name,
      md: sys::$md,
      xof_len: None,
      hmac: true,
    }
  };
  ($name:literal, $md:ident, no_hmac) => {
    Algorithm {
      name: $name,
      md: sys::$md,
      xof_len: None,
      hmac: false,
    }
  };
  ($name:literal, $md:ident, xof $len:literal) => {
    Algorithm {
      name: $name,
      md: sys::$md,
      xof_len: Some($len),
      hmac: false,
    }
  };
}

/// Keep in sync with `CryptoHasher.algorithms` in `00_crypto.ts` (the smoke
/// test `crypto_hasher.js` checks that they agree).
const ALGORITHMS: &[Algorithm] = &[
  algo!("md5", EVP_md5),
  algo!("sha1", EVP_sha1),
  algo!("sha224", EVP_sha224),
  algo!("sha256", EVP_sha256),
  algo!("sha384", EVP_sha384),
  algo!("sha512", EVP_sha512),
  algo!("sha512-256", EVP_sha512_256),
  algo!("sha3-224", EVP_sha3_224),
  algo!("sha3-256", EVP_sha3_256),
  algo!("sha3-384", EVP_sha3_384),
  algo!("sha3-512", EVP_sha3_512),
  algo!("ripemd160", EVP_ripemd160, no_hmac),
  algo!("blake2b256", EVP_blake2b256, no_hmac),
  algo!("shake128", EVP_shake128, xof 16),
  algo!("shake256", EVP_shake256, xof 32),
];

fn find_algorithm(name: &str) -> Result<Algorithm, JsErrorBox> {
  ALGORITHMS
    .iter()
    .find(|a| a.name == name)
    .copied()
    .ok_or_else(|| {
      JsErrorBox::type_error(format!("Unsupported hash algorithm: {name}"))
    })
}

fn failed(what: &str) -> JsErrorBox {
  JsErrorBox::generic(format!("{what} failed"))
}

/// Owned `EVP_MD_CTX`.
struct MdCtx(*mut sys::EVP_MD_CTX);

impl MdCtx {
  fn new(algorithm: Algorithm) -> Result<Self, JsErrorBox> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::EVP_MD_CTX_new() };
    if ctx.is_null() {
      return Err(failed("EVP_MD_CTX_new"));
    }
    let ctx = Self(ctx);
    ctx.init(algorithm)?;
    Ok(ctx)
  }

  fn init(&self, algorithm: Algorithm) -> Result<(), JsErrorBox> {
    // SAFETY: `self.0` is a live context; `md` returns a static `EVP_MD`.
    let ok =
      unsafe { sys::EVP_DigestInit_ex(self.0, (algorithm.md)(), null_mut()) };
    if ok == 1 {
      Ok(())
    } else {
      Err(failed("EVP_DigestInit_ex"))
    }
  }

  fn update(&self, data: &[u8]) -> Result<(), JsErrorBox> {
    // SAFETY: `self.0` is live and initialised; `data` is a valid slice.
    let ok = unsafe {
      sys::EVP_DigestUpdate(self.0, data.as_ptr().cast(), data.len())
    };
    if ok == 1 {
      Ok(())
    } else {
      Err(failed("EVP_DigestUpdate"))
    }
  }

  fn copy(&self) -> Result<Self, JsErrorBox> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::EVP_MD_CTX_new() };
    if ctx.is_null() {
      return Err(failed("EVP_MD_CTX_new"));
    }
    let out = Self(ctx);
    // SAFETY: both contexts are live.
    if unsafe { sys::EVP_MD_CTX_copy_ex(out.0, self.0) } == 1 {
      Ok(out)
    } else {
      Err(failed("EVP_MD_CTX_copy_ex"))
    }
  }

  /// Finalizes into `out` and resets the context to its initial state.
  fn finalize_and_reset(
    &self,
    algorithm: Algorithm,
    out: &mut [u8; MAX_OUTPUT],
  ) -> Result<(), JsErrorBox> {
    let ok = match algorithm.xof_len {
      // SAFETY: `out` holds at least `len` (<= MAX_OUTPUT) bytes.
      Some(len) => unsafe {
        sys::EVP_DigestFinalXOF(self.0, out.as_mut_ptr(), len)
      },
      None => {
        let mut len = 0u32;
        // SAFETY: `out` is MAX_OUTPUT bytes, the largest digest.
        unsafe { sys::EVP_DigestFinal_ex(self.0, out.as_mut_ptr(), &mut len) }
      }
    };
    if ok != 1 {
      return Err(failed("EVP_DigestFinal_ex"));
    }
    self.init(algorithm)
  }
}

impl Drop for MdCtx {
  fn drop(&mut self) {
    // SAFETY: uniquely owned context.
    unsafe { sys::EVP_MD_CTX_free(self.0) }
  }
}

/// Owned `HMAC_CTX`, cleansed before it is freed.
struct HmacCtx(*mut sys::HMAC_CTX);

impl HmacCtx {
  fn new(algorithm: Algorithm, key: &[u8]) -> Result<Self, JsErrorBox> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::HMAC_CTX_new() };
    if ctx.is_null() {
      return Err(failed("HMAC_CTX_new"));
    }
    let ctx = Self(ctx);
    // SAFETY: `ctx.0` is live; `key` is a valid slice (an empty key is a
    // valid HMAC key); `md` returns a static `EVP_MD`.
    let ok = unsafe {
      sys::HMAC_Init_ex(
        ctx.0,
        key.as_ptr().cast(),
        key.len(),
        (algorithm.md)(),
        null_mut(),
      )
    };
    if ok == 1 {
      Ok(ctx)
    } else {
      Err(failed("HMAC_Init_ex"))
    }
  }

  fn update(&self, data: &[u8]) -> Result<(), JsErrorBox> {
    // SAFETY: `self.0` is live and initialised; `data` is a valid slice.
    let ok = unsafe { sys::HMAC_Update(self.0, data.as_ptr(), data.len()) };
    if ok == 1 {
      Ok(())
    } else {
      Err(failed("HMAC_Update"))
    }
  }

  fn copy(&self) -> Result<Self, JsErrorBox> {
    // SAFETY: returns a new context or null.
    let ctx = unsafe { sys::HMAC_CTX_new() };
    if ctx.is_null() {
      return Err(failed("HMAC_CTX_new"));
    }
    let out = Self(ctx);
    // SAFETY: both contexts are live.
    if unsafe { sys::HMAC_CTX_copy_ex(out.0, self.0) } == 1 {
      Ok(out)
    } else {
      Err(failed("HMAC_CTX_copy_ex"))
    }
  }

  fn finalize(&self, out: &mut [u8; MAX_OUTPUT]) -> Result<(), JsErrorBox> {
    let mut len = 0u32;
    // SAFETY: `out` is MAX_OUTPUT bytes, the largest MAC.
    let ok = unsafe { sys::HMAC_Final(self.0, out.as_mut_ptr(), &mut len) };
    if ok == 1 {
      Ok(())
    } else {
      Err(failed("HMAC_Final"))
    }
  }
}

impl Drop for HmacCtx {
  fn drop(&mut self) {
    // SAFETY: uniquely owned context; the key-derived state is zeroed first.
    unsafe {
      sys::HMAC_CTX_cleanse(self.0);
      sys::HMAC_CTX_free(self.0);
    }
  }
}

enum State {
  Hash(MdCtx),
  /// `None` once digested.
  Hmac(Option<HmacCtx>),
}

pub struct CryptoHasher {
  algorithm: Algorithm,
  byte_length: usize,
  state: RefCell<State>,
}

// SAFETY: no v8 values are held; the contexts are plain C allocations.
unsafe impl GarbageCollected for CryptoHasher {
  fn trace(&self, _visitor: &mut v8::cppgc::Visitor) {}

  fn get_name(&self) -> &'static CStr {
    c"CryptoHasher"
  }
}

fn consumed() -> JsErrorBox {
  JsErrorBox::type_error("HMAC has been consumed and is no longer usable")
}

/// The bytes of an `ArrayBufferView` over any backing buffer.
///
/// # Safety
///
/// The slice must not outlive the call that received the view, and no JS may
/// run while it is alive.
unsafe fn view_bytes<'a>(
  value: v8::Local<'_, v8::Value>,
  what: &str,
) -> Result<&'a mut [u8], JsErrorBox> {
  let Ok(view) = v8::Local::<v8::ArrayBufferView>::try_from(value) else {
    return Err(JsErrorBox::type_error(format!(
      "{what} must be an ArrayBuffer, a SharedArrayBuffer or an ArrayBufferView"
    )));
  };
  let len = view.byte_length();
  let ptr = view.data();
  if len == 0 || ptr.is_null() {
    return Ok(&mut []);
  }
  // SAFETY: V8 guarantees `len` bytes at `data()` for a live view; the
  // caller upholds the lifetime and aliasing contract.
  Ok(unsafe { std::slice::from_raw_parts_mut(ptr.cast::<u8>(), len) })
}

/// The bytes of an `ArrayBuffer`, a `SharedArrayBuffer` or an `ArrayBufferView`
/// over either: the inputs that are only read.
///
/// # Safety
///
/// As for [`view_bytes`].
unsafe fn buffer_bytes<'a>(
  value: v8::Local<'_, v8::Value>,
  what: &str,
) -> Result<&'a mut [u8], JsErrorBox> {
  let (ptr, len) = if let Ok(buffer) =
    v8::Local::<v8::ArrayBuffer>::try_from(value)
  {
    (buffer.data().map(|p| p.as_ptr()), buffer.byte_length())
  } else if let Ok(buffer) = v8::Local::<v8::SharedArrayBuffer>::try_from(value)
  {
    (buffer.data().map(|p| p.as_ptr()), buffer.byte_length())
  } else {
    // SAFETY: as for the caller.
    return unsafe { view_bytes(value, what) };
  };
  match ptr {
    Some(ptr) if len > 0 => {
      // SAFETY: V8 guarantees `len` bytes at `data()` of a live buffer; the
      // caller upholds the lifetime and aliasing contract.
      Ok(unsafe { std::slice::from_raw_parts_mut(ptr.cast::<u8>(), len) })
    }
    _ => Ok(&mut []),
  }
}

/// Whether `hashInto` was given (`false`: `undefined`, allocate), after it is
/// checked: an integer-based typed array (the kinds `getRandomValues` takes:
/// no `DataView`, no floating-point array) with room for the whole digest.
fn check_target(
  hash_into: v8::Local<'_, v8::Value>,
  byte_length: usize,
) -> Result<bool, JsErrorBox> {
  if hash_into.is_undefined() {
    return Ok(false);
  }
  let is_integer_array = v8::Local::<v8::ArrayBufferView>::try_from(hash_into)
    .is_ok_and(|view| {
      view.is_int8_array()
        || view.is_uint8_array()
        || view.is_uint8_clamped_array()
        || view.is_int16_array()
        || view.is_uint16_array()
        || view.is_int32_array()
        || view.is_uint32_array()
        || view.is_big_int64_array()
        || view.is_big_uint64_array()
    });
  if !is_integer_array {
    return Err(JsErrorBox::type_error(
      "hashInto must be an integer-based TypedArray",
    ));
  }
  // SAFETY: only the length is read, nothing runs.
  let target = unsafe { view_bytes(hash_into, "hashInto")? };
  if target.len() < byte_length {
    return Err(JsErrorBox::type_error(format!(
      "hashInto must hold at least {byte_length} bytes"
    )));
  }
  Ok(true)
}

/// Writes `digest` to `hash_into` (checked by `check_target`) or to a fresh
/// `Uint8Array` over a new `ArrayBuffer`.
fn deliver<'s>(
  scope: &mut v8::PinScope<'s, '_>,
  hash_into: v8::Local<'s, v8::Value>,
  into_given: bool,
  digest: &[u8],
) -> Result<v8::Local<'s, v8::Value>, JsErrorBox> {
  if into_given {
    // SAFETY: nothing runs between here and the copy.
    let target = unsafe { view_bytes(hash_into, "hashInto")? };
    target[..digest.len()].copy_from_slice(digest);
    return Ok(hash_into);
  }
  let buffer = v8::ArrayBuffer::new(scope, digest.len());
  if let Some(ptr) = buffer.data() {
    // SAFETY: a fresh buffer of `digest.len()` bytes.
    unsafe {
      std::slice::from_raw_parts_mut(ptr.as_ptr().cast::<u8>(), digest.len())
        .copy_from_slice(digest);
    }
  }
  let array = v8::Uint8Array::new(scope, buffer, 0, digest.len())
    .ok_or_else(|| failed("Uint8Array allocation"))?;
  Ok(array.into())
}

fn string_arg(
  value: v8::Local<'_, v8::Value>,
  what: &str,
  scope: &mut v8::PinScope<'_, '_>,
) -> Result<String, JsErrorBox> {
  if !value.is_string() {
    return Err(JsErrorBox::type_error(format!("{what} must be a string")));
  }
  Ok(value.to_rust_string_lossy(scope))
}

#[op2]
impl CryptoHasher {
  #[constructor]
  #[required(1)]
  #[cppgc]
  fn constructor<'a>(
    scope: &mut v8::PinScope<'a, '_>,
    #[varargs] args: Option<&v8::FunctionCallbackArguments<'a>>,
  ) -> Result<CryptoHasher, JsErrorBox> {
    let args = args.expect("constructor requires arguments");
    let name = string_arg(args.get(0), "algorithm", scope)?;
    let algorithm = find_algorithm(&name)?;
    let key = args.get(1);
    let state = if key.is_undefined() {
      State::Hash(MdCtx::new(algorithm)?)
    } else {
      if !algorithm.hmac {
        return Err(JsErrorBox::type_error(format!(
          "HMAC is not supported for {name}"
        )));
      }
      // SAFETY: the key is only read within this call.
      let key = unsafe { buffer_bytes(key, "hmacKey")? };
      State::Hmac(Some(HmacCtx::new(algorithm, key)?))
    };
    Ok(CryptoHasher {
      byte_length: algorithm.output_len(),
      algorithm,
      state: RefCell::new(state),
    })
  }

  #[getter]
  #[string]
  fn algorithm(&self) -> &'static str {
    self.algorithm.name
  }

  #[getter]
  fn byte_length(&self) -> u32 {
    self.byte_length as u32
  }

  #[required(1)]
  fn update(
    &self,
    #[this] this: v8::Global<v8::Object>,
    input: v8::Local<v8::Value>,
  ) -> Result<v8::Global<v8::Object>, JsErrorBox> {
    // SAFETY: the bytes are only read within this call.
    let input = unsafe { buffer_bytes(input, "input")? };
    match &*self.state.borrow() {
      State::Hash(ctx) => ctx.update(input)?,
      State::Hmac(Some(ctx)) => ctx.update(input)?,
      State::Hmac(None) => return Err(consumed()),
    }
    Ok(this)
  }

  #[cppgc]
  fn copy(&self) -> Result<CryptoHasher, JsErrorBox> {
    let state = match &*self.state.borrow() {
      State::Hash(ctx) => State::Hash(ctx.copy()?),
      State::Hmac(Some(ctx)) => State::Hmac(Some(ctx.copy()?)),
      State::Hmac(None) => return Err(consumed()),
    };
    Ok(CryptoHasher {
      algorithm: self.algorithm,
      byte_length: self.byte_length,
      state: RefCell::new(state),
    })
  }

  fn digest<'s>(
    &self,
    scope: &mut v8::PinScope<'s, '_>,
    hash_into: v8::Local<'s, v8::Value>,
  ) -> Result<v8::Local<'s, v8::Value>, JsErrorBox> {
    let mut state = self.state.borrow_mut();
    if matches!(&*state, State::Hmac(None)) {
      return Err(consumed());
    }
    // Before anything is finalized, so that a failure keeps the state.
    let into_given = check_target(hash_into, self.byte_length)?;
    let mut out = [0u8; MAX_OUTPUT];
    match &mut *state {
      State::Hash(ctx) => ctx.finalize_and_reset(self.algorithm, &mut out)?,
      State::Hmac(slot) => {
        let ctx = slot.take().expect("checked above");
        // The context is dropped (cleansed and freed) even if this fails.
        ctx.finalize(&mut out)?;
      }
    }
    deliver(scope, hash_into, into_given, &out[..self.byte_length])
  }

  #[required(2)]
  #[static_method]
  fn hash<'s>(
    scope: &mut v8::PinScope<'s, '_>,
    #[varargs] args: Option<&v8::FunctionCallbackArguments<'s>>,
  ) -> Result<v8::Local<'s, v8::Value>, JsErrorBox> {
    let args = args.expect("static hash requires arguments");
    let name = string_arg(args.get(0), "algorithm", scope)?;
    let algorithm = find_algorithm(&name)?;
    let byte_length = algorithm.output_len();
    // SAFETY: the input is only read within this call.
    let input = unsafe { buffer_bytes(args.get(1), "input")? };
    let hash_into = args.get(2);
    let into_given = check_target(hash_into, byte_length)?;
    let ctx = MdCtx::new(algorithm)?;
    ctx.update(input)?;
    let mut out = [0u8; MAX_OUTPUT];
    ctx.finalize_and_reset(algorithm, &mut out)?;
    deliver(scope, hash_into, into_given, &out[..byte_length])
  }
}
