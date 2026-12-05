// Copyright 2018-2026 the Deno authors. MIT license.

mod certs;
mod flags;
mod import_permissions;
mod loader;
mod logger;
mod remote;
mod test_ops;
mod version;
mod wording;
mod worker;

/// The TypeScript declarations `de-runtime types` prints, generated from the runtime's sources by
/// `tools/gen_types.js` (`tools/typecheck.js` checks that they are up to date).
const TYPES: &str = include_str!("dts/lib.de-runtime.d.ts");

/// As upstream: a panicking task must not leave the process running with a
/// half-dead runtime (Tokio does not exit when a task panics), and a panic is
/// a bug to report rather than a normal exit.
fn setup_panic_hook() {
  let orig_hook = std::panic::take_hook();
  std::panic::set_hook(Box::new(move |panic_info| {
    eprintln!("\n============================================================");
    eprintln!("de-runtime has panicked. This is a bug in de-runtime.");
    eprintln!("If you can reliably reproduce this panic, include the");
    eprintln!("reproduction steps and re-run with the RUST_BACKTRACE=1 env");
    eprintln!("var set and include the backtrace in your report.");
    eprintln!();
    eprintln!(
      "Platform: {} {}",
      std::env::consts::OS,
      std::env::consts::ARCH
    );
    eprintln!(
      "Version: {} (implements deno {})",
      env!("CARGO_PKG_VERSION"),
      version::DENO_VERSION
    );
    eprintln!("Args: {:?}", std::env::args().collect::<Vec<_>>());
    eprintln!();
    orig_hook(panic_info);
    std::process::exit(1);
  }));
}

fn main() {
  setup_panic_hook();
  // As in `deno`, arguments that are not valid UTF-8 are converted lossily
  // (U+FFFD) instead of making the program panic.
  let args: Vec<String> = std::env::args_os()
    .skip(1)
    .map(|arg| arg.to_string_lossy().into_owned())
    .collect();
  let flags = match flags::parse(args) {
    Ok(flags::Command::Run(flags)) => flags,
    Ok(flags::Command::Types) => {
      use std::io::Write;
      // The output of tools/gen_types.js. A closed pipe (`de-runtime types | head`) is not an error.
      let _ = std::io::stdout().write_all(TYPES.as_bytes());
      return;
    }
    Ok(flags::Command::Help) => {
      print!("{}", flags::USAGE);
      return;
    }
    Ok(flags::Command::Version) => {
      println!(
        "de-runtime {} (implements deno {})",
        env!("CARGO_PKG_VERSION"),
        version::DENO_VERSION
      );
      return;
    }
    Err(message) => {
      // Exit code 1, as `deno` does for invalid arguments.
      eprintln!("error: {message}\n\nFor usage, run `de-runtime --help`.");
      std::process::exit(1);
    }
  };

  {
    // The first element stands in for the program name.
    let mut v8_args = vec!["UNUSED_BUT_NECESSARY_ARG0".to_string()];
    v8_args.extend(flags::DEFAULT_V8_FLAGS.iter().map(|flag| flag.to_string()));
    if flags.inspector_address().is_some() {
      v8_args
        .extend(flags::INSPECT_V8_FLAGS.iter().map(|flag| flag.to_string()));
    }
    v8_args.extend(flags.v8_flags.iter().cloned());
    let unknown = deno_core::v8_set_flags(v8_args);
    if unknown.len() > 1 {
      eprintln!(
        "error: V8 did not recognize flag '{}'",
        unknown[1..].join("', '")
      );
      eprintln!("\nFor a list of V8 flags, use '--v8-flags=--help'");
      std::process::exit(1);
    }
    if flags.v8_help() {
      // As upstream: V8 has printed its flags; nothing is run.
      std::process::exit(0);
    }
  }

  logger::init(flags.log_level);
  if flags.permission_flags_after_script {
    log::warn!(
      "Permission flags have likely been incorrectly set after the script argument.\nTo grant permissions, set them before the script argument. For example:\n    deno run --allow-read=. main.js"
    );
  }

  // Needed by the TLS stack (fetch, WebSocket, Deno.connectTls, ...).
  let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();

  // Optional permission broker: every permission check is forwarded to the
  // process listening on this Unix socket. The mechanism lives in
  // `deno_permissions`; this is only its activation.
  if let Ok(socket_path) = std::env::var("DENO_PERMISSION_BROKER_PATH") {
    deno_runtime::deno_permissions::broker::set_broker(
      deno_runtime::deno_permissions::broker::PermissionBroker::new(
        socket_path,
      ),
    );
  }

  match worker::run(flags) {
    Ok(code) => std::process::exit(code),
    Err(message) => {
      eprintln!("error: {message}");
      std::process::exit(1);
    }
  }
}
