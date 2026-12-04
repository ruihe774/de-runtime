// Copyright 2018-2026 the Deno authors. MIT license.

//! Inert stand-in for upstream's OpenTelemetry extension.
//!
//! De-runtime does not export telemetry. The crate and the extension name are
//! kept so that the runtime bootstrap stays close to upstream. Tracing and
//! metrics are always disabled and there is no JS for them.

deno_core::extension!(deno_telemetry,);

/// Bootstrap configuration; always "everything disabled".
#[derive(Default, Debug, Clone)]
pub struct OtelConfig;

impl OtelConfig {
  /// Same layout as upstream: `[tracing, metrics, console]`, no propagators.
  pub fn as_v8(&self) -> Box<[u8]> {
    Box::new([0, 0, 0])
  }
}
