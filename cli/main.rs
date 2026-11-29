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

fn main() {
  // As in `deno`, arguments that are not valid UTF-8 are converted lossily
  // (U+FFFD) instead of making the program panic.
  let args: Vec<String> = std::env::args_os()
    .skip(1)
    .map(|arg| arg.to_string_lossy().into_owned())
    .collect();
  let flags = match flags::parse(args) {
    Ok(flags::Command::Run(flags)) => flags,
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

  if !flags.v8_flags.is_empty() {
    // The first element stands in for the program name.
    let mut v8_args = vec!["UNUSED_BUT_NECESSARY_ARG0".to_string()];
    v8_args.extend(flags.v8_flags.iter().cloned());
    let unknown = deno_core::v8_set_flags(v8_args);
    if unknown.len() > 1 {
      eprintln!("error: unknown V8 flags: {}", unknown[1..].join(" "));
      std::process::exit(2);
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
