// Copyright 2018-2026 the Deno authors. MIT license.

//! `Deno.x.hash`: the non-cryptographic checksums CRC-32 (`crc32fast`) and
//! Adler-32 (`simd-adler32`), as fast ops over a `Uint8Array` (the JS
//! wrappers convert the BufferSource, as a fast call's `#[buffer]` does not
//! check the element type).

use deno_core::op2;

/// CRC-32 (IEEE) of `data`, continuing from the checksum `seed` of earlier
/// data (0 starts a new one).
#[op2(fast)]
pub fn op_hash_crc32(#[buffer] data: &[u8], seed: u32) -> u32 {
  let mut hasher = crc32fast::Hasher::new_with_initial(seed);
  hasher.update(data);
  hasher.finalize()
}

/// Adler-32 of `data`, continuing from the checksum `seed` of earlier data
/// (1 starts a new one).
#[op2(fast)]
pub fn op_hash_adler32(#[buffer] data: &[u8], seed: u32) -> u32 {
  let mut adler = simd_adler32::Adler32::from_checksum(seed);
  adler.write(data);
  adler.finish()
}
