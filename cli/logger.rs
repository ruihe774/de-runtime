// Copyright 2018-2026 the Deno authors. MIT license.

//! The `log` logger of the binary: everything `runtime/` and `ext/` report
//! through `log::{info,warn,error}!` ends up on stderr, as in `deno`.

use std::io::Write;

use log::Level;

struct Logger {
  level: std::sync::OnceLock<Level>,
}

static LOGGER: Logger = Logger {
  level: std::sync::OnceLock::new(),
};

/// Targets whose debug/trace records are noise (as in `deno`).
const QUIET_TARGETS: &[&str] = &[
  "swc_", "tokio", "tracing", "rustls", "hyper", "h2", "reqwest", "mio",
];

impl log::Log for Logger {
  fn enabled(&self, metadata: &log::Metadata) -> bool {
    metadata.level() <= *self.level.get().unwrap_or(&Level::Info)
      && (metadata.level() <= Level::Info
        || !QUIET_TARGETS
          .iter()
          .any(|t| metadata.target().starts_with(t)))
  }

  fn log(&self, record: &log::Record) {
    if !self.enabled(record.metadata()) {
      return;
    }
    let mut stderr = std::io::stderr().lock();
    // Errors, warnings and info are printed as they are; the more verbose
    // levels get a prefix naming their origin.
    let _ = if record.level() <= Level::Info {
      writeln!(stderr, "{}", record.args())
    } else {
      let mut target = record.target().to_string();
      if let Some(line) = record.line() {
        target.push(':');
        target.push_str(&line.to_string());
      }
      writeln!(
        stderr,
        "{} RS - {} - {}",
        record.level(),
        target,
        record.args()
      )
    };
  }

  fn flush(&self) {}
}

/// Installs the logger; `level` is `-L`/`-q`, `info` by default.
pub fn init(level: Option<Level>) {
  let level = level.unwrap_or(Level::Info);
  let _ = LOGGER.level.set(level);
  let _ = log::set_logger(&LOGGER);
  log::set_max_level(level.to_level_filter());
}
