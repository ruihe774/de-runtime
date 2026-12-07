// Copyright 2018-2026 the Deno authors. MIT license.

//! The Deno version this runtime implements (from `cli/version.txt`, see
//! `cli/build.rs`). Update it together with every merge from upstream.

/// Reported as `Deno.version.deno`.
pub const DENO_VERSION: &str = env!("DENO_VERSION");

/// The de-runtime release itself, reported as `Deno.version.deRuntime`.
pub const DE_RUNTIME_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Sent as the default `User-Agent` of `fetch` and WebSocket requests.
pub const USER_AGENT: &str = concat!("Deno/", env!("DENO_VERSION"));
