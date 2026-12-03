// Copyright 2018-2026 the Deno authors. MIT license.

//! The single source of truth for which extensions the runtime loads and in
//! which order.
//!
//! The snapshot builder (`snapshot.rs`), the op-registration list for the
//! snapshot (`snapshot_info.rs`), the main worker (`worker.rs`) and web
//! workers (`web_worker.rs`) each construct their extensions differently
//! (`init` vs `lazy_init`, different arguments), but they all fill in the
//! same [`RuntimeExtensions`] struct. Adding or removing an extension means
//! changing this file (the list and [`RuntimeExtensions::into_vec`]) and the
//! compiler then points at each construction site that needs updating; the
//! ordering lives only here.
//!
//! The extensions are a single unit; subsets are not supported. The JS of every
//! registered extension is linked eagerly and imports ops and modules across
//! extensions by name, some of them cyclically (`deno_web`'s WebTransport
//! imports `deno_net`, which depends on `deno_web`; `deno_fetch`'s responses
//! import ops of `deno_http`, which depends on `deno_fetch`). The `deps` lists
//! therefore only cover the acyclic part of the graph and do not describe what
//! an extension needs in order to initialize.

use deno_core::Extension;

/// One field per extension, in no particular order; the load order is defined
/// by [`RuntimeExtensions::into_vec`].
pub struct RuntimeExtensions {
  pub telemetry: Extension,
  // Web APIs
  pub webidl: Extension,
  pub web: Extension,
  pub fetch: Extension,
  pub websocket: Extension,
  pub crypto: Extension,
  pub net: Extension,
  pub tls: Extension,
  pub http: Extension,
  pub io: Extension,
  pub fs: Extension,
  pub os: Extension,
  pub process: Extension,
  // Ops from this crate
  pub runtime_ops: Extension,
  pub worker_host: Extension,
  pub fs_events: Extension,
  pub permissions: Extension,
  pub tty: Extension,
  pub http_runtime: Extension,
  pub bootstrap: Extension,
  pub runtime: Extension,
  pub web_worker: Extension,
}

impl RuntimeExtensions {
  /// The extensions in load order. The order is significant: extensions
  /// listed later may depend on earlier ones (see `deps` in `shared.rs`), and
  /// the snapshot and the runtime must agree on it.
  pub fn into_vec(self) -> Vec<Extension> {
    let Self {
      telemetry,
      webidl,
      web,
      fetch,
      websocket,
      crypto,
      net,
      tls,
      http,
      io,
      fs,
      os,
      process,
      runtime_ops,
      worker_host,
      fs_events,
      permissions,
      tty,
      http_runtime,
      bootstrap,
      runtime,
      web_worker,
    } = self;
    vec![
      telemetry,
      webidl,
      web,
      fetch,
      websocket,
      crypto,
      net,
      tls,
      http,
      io,
      fs,
      os,
      process,
      runtime_ops,
      worker_host,
      fs_events,
      permissions,
      tty,
      http_runtime,
      bootstrap,
      runtime,
      web_worker,
    ]
  }
}
