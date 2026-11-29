// Copyright 2018-2026 the Deno authors. MIT license.

use std::sync::Arc;

use deno_core::Extension;

use crate::extension_list::RuntimeExtensions;
use crate::ops;
use crate::shared::runtime;

pub fn get_extensions_in_snapshot() -> Vec<Extension> {
  let fs = std::sync::Arc::new(deno_fs::RealFs);
  RuntimeExtensions {
    telemetry: deno_telemetry::deno_telemetry::init(),
    webidl: deno_webidl::deno_webidl::init(),
    web: deno_web::deno_web::init(
      deno_web::BlobStore::default_arc(),
      Default::default(),
      Default::default(),
      deno_web::InMemoryBroadcastChannel::default(),
    ),
    fetch: deno_fetch::deno_fetch::init(Default::default()),
    websocket: deno_websocket::deno_websocket::init(),
    crypto: deno_crypto::deno_crypto::init(None),
    net: deno_net::deno_net::init(None, None),
    tls: deno_tls::deno_tls::init(),
    http: deno_http::deno_http::init(deno_http::Options::default()),
    io: deno_io::deno_io::init(Some(Default::default())),
    fs: deno_fs::deno_fs::init(fs.clone()),
    os: deno_os::deno_os::init(Default::default()),
    process: deno_process::deno_process::init(Default::default()),
    runtime_ops: ops::runtime::deno_runtime::init(
      "deno:runtime".parse().unwrap(),
    ),
    worker_host: ops::worker_host::deno_worker_host::init(
      Arc::new(|_| unreachable!("not used in snapshot.")),
      None,
    ),
    fs_events: ops::fs_events::deno_fs_events::init(),
    permissions: ops::permissions::deno_permissions::init(),
    tty: ops::tty::deno_tty::init(),
    http_runtime: ops::http::deno_http_runtime::init(),
    bootstrap: ops::bootstrap::deno_bootstrap::init(None, false),
    runtime: runtime::init(),
    web_worker: ops::web_worker::deno_web_worker::init(),
  }
  .into_vec()
}
