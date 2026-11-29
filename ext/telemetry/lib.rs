// Copyright 2018-2026 the Deno authors. MIT license.

//! Inert stand-in for upstream's OpenTelemetry extension.
//!
//! De-runtime does not export telemetry. The crate name, the extension name
//! and the lazily loaded `ext:deno_telemetry/{telemetry,util}.ts` modules are
//! kept so that `ext/http`, `ext/fetch` and the runtime bootstrap stay close
//! to upstream. Tracing and metrics are always disabled.

deno_core::extension!(
  deno_telemetry,
  lazy_loaded_js = ["telemetry.ts", "util.ts"],
);

/// Bootstrap configuration; always "everything disabled".
#[derive(Default, Debug, Clone)]
pub struct OtelConfig;

impl OtelConfig {
  /// Same layout as upstream: `[tracing, metrics, console]`, no propagators.
  pub fn as_v8(&self) -> Box<[u8]> {
    Box::new([0, 0, 0])
  }
}
