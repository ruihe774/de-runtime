// Copyright 2018-2026 the Deno authors. MIT license.

use std::io::Write;
use std::path::PathBuf;
use std::rc::Rc;

use deno_core::Extension;
use deno_core::snapshot::*;

use crate::extension_list::RuntimeExtensions;
use crate::ops;
use crate::ops::bootstrap::SnapshotOptions;
use crate::shared::runtime;

/// Builds the startup snapshot at `snapshot_path` and returns the paths that
/// were read from disk (also emitted as `cargo:rerun-if-changed`).
pub fn create_runtime_snapshot(
  snapshot_path: PathBuf,
  snapshot_options: SnapshotOptions,
  // NOTE: For embedders that wish to add additional extensions to the snapshot
  custom_extensions: Vec<Extension>,
) -> Vec<PathBuf> {
  let mut extensions: Vec<Extension> = RuntimeExtensions {
    telemetry: deno_telemetry::deno_telemetry::lazy_init(),
    webidl: deno_webidl::deno_webidl::lazy_init(),
    web: deno_web::deno_web::lazy_init(),
    fetch: deno_fetch::deno_fetch::lazy_init(),
    websocket: deno_websocket::deno_websocket::lazy_init(),
    crypto: deno_crypto::deno_crypto::lazy_init(),
    net: deno_net::deno_net::lazy_init(),
    tls: deno_tls::deno_tls::lazy_init(),
    http: deno_http::deno_http::lazy_init(),
    io: deno_io::deno_io::lazy_init(),
    fs: deno_fs::deno_fs::lazy_init(),
    os: deno_os::deno_os::lazy_init(),
    process: deno_process::deno_process::lazy_init(),
    runtime_ops: ops::runtime::deno_runtime::lazy_init(),
    worker_host: ops::worker_host::deno_worker_host::lazy_init(),
    fs_events: ops::fs_events::deno_fs_events::lazy_init(),
    permissions: ops::permissions::deno_permissions::lazy_init(),
    tty: ops::tty::deno_tty::lazy_init(),
    http_runtime: ops::http::deno_http_runtime::lazy_init(),
    bootstrap: ops::bootstrap::deno_bootstrap::init(
      Some(snapshot_options),
      false,
    ),
    runtime: runtime::lazy_init(),
    web_worker: ops::web_worker::deno_web_worker::lazy_init(),
  }
  .into_vec();
  extensions.extend(custom_extensions);

  let output = create_snapshot(
    CreateSnapshotOptions {
      cargo_manifest_dir: env!("CARGO_MANIFEST_DIR"),
      startup_snapshot: None,
      extensions,
      extension_transpiler: Some(Rc::new(
        crate::transpile::maybe_transpile_source,
      )),
      with_runtime_cb: None,
    },
    None,
  )
  .unwrap();
  let mut snapshot = std::fs::File::create(snapshot_path).unwrap();
  snapshot.write_all(&output.output).unwrap();

  #[allow(clippy::print_stdout, reason = "necessary for build code")]
  for path in &output.files_loaded_during_snapshot {
    println!("cargo:rerun-if-changed={}", path.display());
  }

  output.files_loaded_during_snapshot
}
