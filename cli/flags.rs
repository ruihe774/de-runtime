// Copyright 2018-2026 the Deno authors. MIT license.

//! Argument parsing for `de-runtime run`.

use deno_runtime::deno_permissions::PermissionsOptions;

pub const USAGE: &str = "\
de-runtime: a minimal JavaScript/TypeScript runtime

USAGE:
    de-runtime run [OPTIONS] <FILE|URL> [ARGS...]

OPTIONS:
    -A, --allow-all              Allow all permissions
        --allow-read[=<PATHS>]   Allow file system read access
        --allow-write[=<PATHS>]  Allow file system write access
        --allow-net[=<HOSTS>]    Allow network access
        --allow-env[=<VARS>]     Allow access to environment variables
        --allow-run[=<PROGS>]    Allow running subprocesses
        --allow-sys[=<APIS>]     Allow access to system information
        --allow-ffi[=<PATHS>]    Allow loading dynamic libraries
        --allow-import[=<HOSTS>] Allow importing remote modules
        --import-map=<FILE>      Load an import map
    -h, --help                   Print help
    -V, --version                Print version

ENVIRONMENT:
    DE_RUNTIME_DIR                 Cache directory (default: ~/.cache/de-runtime)
    DENO_PERMISSION_BROKER_PATH    Unix socket of a permission broker
";

pub struct RunFlags {
  pub entry: String,
  pub script_args: Vec<String>,
  pub import_map: Option<String>,
  pub allow_all: bool,
  pub permissions: PermissionsOptions,
}

pub enum Command {
  Run(RunFlags),
  Help,
  Version,
}

pub fn parse(mut args: Vec<String>) -> Result<Command, String> {
  if args.is_empty() {
    return Ok(Command::Help);
  }
  match args.remove(0).as_str() {
    "-h" | "--help" | "help" => return Ok(Command::Help),
    "-V" | "--version" | "version" => return Ok(Command::Version),
    "run" => {}
    other => return Err(format!("unknown subcommand `{other}`")),
  }

  let mut flags = RunFlags {
    entry: String::new(),
    script_args: Vec::new(),
    import_map: None,
    allow_all: false,
    permissions: PermissionsOptions::default(),
  };
  while args.first().is_some_and(|a| a.starts_with('-')) {
    let arg = args.remove(0);
    if arg == "-h" || arg == "--help" {
      return Ok(Command::Help);
    }
    if arg == "-A" || arg == "--allow-all" {
      flags.allow_all = true;
    } else if let Some(path) = arg.strip_prefix("--import-map=") {
      flags.import_map = Some(path.to_string());
    } else if let Some(rest) = arg.strip_prefix("--allow-") {
      // `--allow-<kind>[=a,b,c]`; no value allows everything of that kind.
      let (kind, list) = match rest.split_once('=') {
        Some((kind, v)) => (kind, v.split(',').map(String::from).collect()),
        None => (rest, Vec::new()),
      };
      let p = &mut flags.permissions;
      match kind {
        "read" => p.allow_read = Some(list),
        "write" => p.allow_write = Some(list),
        "net" => p.allow_net = Some(list),
        "env" => p.allow_env = Some(list),
        "run" => p.allow_run = Some(list),
        "sys" => p.allow_sys = Some(list),
        "ffi" => p.allow_ffi = Some(list),
        "import" => p.allow_import = Some(list),
        _ => return Err(format!("unknown flag `{arg}`")),
      }
    } else {
      return Err(format!("unknown flag `{arg}`"));
    }
  }
  if args.is_empty() {
    return Err("missing script to run".to_string());
  }
  flags.entry = args.remove(0);
  flags.script_args = args;
  Ok(Command::Run(flags))
}
