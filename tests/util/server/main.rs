// Copyright 2018-2026 the Deno authors. MIT license.

//! HTTP/TLS/WebSocket test server used by the `tests/unit` conformance tests.
//! See `README.md` for the port table and the readiness protocol.

#![allow(clippy::print_stdout, reason = "test server output")]
#![allow(clippy::print_stderr, reason = "test server output")]

use std::path::PathBuf;

pub mod https;
pub mod servers;

/// Root of the repository. Resolved at compile time from the location of this
/// crate (`<root>/tests/util/server`), so it does not depend on the current
/// working directory or on the cargo target directory.
pub fn root_path() -> PathBuf {
  let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
  manifest_dir
    .ancestors()
    .nth(3)
    .expect("unexpected crate location")
    .to_path_buf()
}

pub fn tests_path() -> PathBuf {
  root_path().join("tests")
}

pub fn testdata_path() -> PathBuf {
  tests_path().join("testdata")
}

fn main() {
  rustls::crypto::aws_lc_rs::default_provider()
    .install_default()
    .unwrap();
  setup_panic_hook();
  servers::run_all_servers();
}

fn setup_panic_hook() {
  // Tokio does not exit the process when a task panics, so we define a custom
  // panic hook to implement this behaviour.
  let orig_hook = std::panic::take_hook();
  std::panic::set_hook(Box::new(move |panic_info| {
    std::eprintln!(
      "\n============================================================"
    );
    std::eprintln!("Test server panicked!\n");
    orig_hook(panic_info);
    std::process::exit(1);
  }));
}
