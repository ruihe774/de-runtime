// Copyright 2018-2026 the Deno authors. MIT license.

//! Argument parsing for `de-runtime run`.

use deno_runtime::deno_permissions::PermissionsOptions;

pub const USAGE: &str = "\
de-runtime: a minimal JavaScript/TypeScript runtime

USAGE:
    de-runtime run [OPTIONS] <FILE|URL|-> [ARGS...]     (`-` reads the script from stdin)
    de-runtime eval [-p] [OPTIONS] <CODE> [ARGS...]    (all permissions allowed)

OPTIONS:
    -A, --allow-all              Allow all permissions
    -R, --allow-read[=<PATHS>]   Allow file system read access
    -W, --allow-write[=<PATHS>]  Allow file system write access
    -N, --allow-net[=<HOSTS>]    Allow network access
    -E, --allow-env[=<VARS>]     Allow access to environment variables
        --allow-run[=<PROGS>]    Allow running subprocesses
    -S, --allow-sys[=<APIS>]     Allow access to system information
        --allow-ffi[=<PATHS>]    Allow loading dynamic libraries
    -I, --allow-import[=<HOSTS>] Allow importing remote modules
                                 (short flags can be combined: -RW, -RNE=HOME)
        --deny-<kind>[=<LIST>]   Deny a kind of access (read, write, net, env, run, sys,
                                 ffi, import); takes precedence over --allow-*
        --ignore-read[=<PATHS>], --ignore-env[=<VARS>]
                                 Make denied reads/env vars look absent
        --import-map=<FILE>      Load an import map
        --location=<URL>         Value of `globalThis.location`
        --cert=<FILE>            Trust the CA certificates in a PEM file (repeatable)
        --unsafely-ignore-certificate-errors[=<HOSTS>]
                                 Skip TLS certificate verification
        --unstable-<FEATURE>     Enable an unstable API (e.g. net, worker-options)
        --v8-flags=<FLAGS>       Comma-separated V8 flags
        --coverage=<DIR>         Collect V8 JavaScript coverage of the script and its local
                                 modules into DIR (also set by NODE_V8_COVERAGE)
        --enable-testing-features-do-not-use
                                 Expose APIs only meant for the conformance tests
        --no-prompt              Never ask on the terminal for a missing permission
                                 (also DENO_NO_PROMPT=1); without a terminal on
                                 stdin and stderr it is denied anyway
        --no-lock, --no-config, --no-check
                                 Accepted and ignored (there are no lockfile,
                                 config files or type checker)
    -q, --quiet                  Suppress informational output (log level: error)
    -L, --log-level <LEVEL>      Log level: trace, debug, info, warn or error
    -p, --print                  (eval) Print the result of the expression
    -h, --help                   Print help
    -V, -v, --version            Print version

ENVIRONMENT:
    DE_RUNTIME_DIR                 Cache directory (default: ~/.cache/de-runtime)
    DENO_PERMISSION_BROKER_PATH    Unix socket of a permission broker
    DENO_NO_PROMPT                 `1`: same as --no-prompt
";

pub struct RunFlags {
  pub entry: String,
  pub script_args: Vec<String>,
  pub import_map: Option<String>,
  pub allow_all: bool,
  pub permissions: PermissionsOptions,
  pub location: Option<String>,
  /// PEM files with extra root certificates.
  pub certs: Vec<String>,
  /// `Some(vec![])` skips verification for every host.
  pub unsafely_ignore_certificate_errors: Option<Vec<String>>,
  /// Names of the enabled `--unstable-*` features.
  pub unstable: Vec<&'static str>,
  pub v8_flags: Vec<String>,
  /// `--coverage`/`NODE_V8_COVERAGE`: where to write V8 coverage JSON.
  pub coverage_dir: Option<String>,
  /// `--seed`: seeds `Math.random()` (V8's `--random-seed`) and `crypto`.
  pub seed: Option<u64>,
  pub enable_testing_features: bool,
  /// `-L`/`-q`; `None` is `info`.
  pub log_level: Option<log::Level>,
  /// A script argument looks like a permission flag (`run main.js --allow-net`).
  pub permission_flags_after_script: bool,
  /// `eval`: the source to run instead of loading `entry`.
  pub eval: Option<String>,
}

#[allow(
  clippy::large_enum_variant,
  reason = "constructed once at startup; boxing RunFlags adds churn for no gain"
)]
pub enum Command {
  Run(RunFlags),
  Help,
  Version,
}

pub fn parse(mut args: Vec<String>) -> Result<Command, String> {
  if args.is_empty() {
    return Ok(Command::Help);
  }
  let mut is_eval = false;
  let mut print = false;
  match args.remove(0).as_str() {
    "-h" | "--help" | "help" => return Ok(Command::Help),
    "-V" | "-v" | "--version" | "version" => return Ok(Command::Version),
    "run" => {}
    "eval" => is_eval = true,
    other => return Err(format!("unknown subcommand `{other}`")),
  }

  let mut flags = RunFlags {
    entry: String::new(),
    script_args: Vec::new(),
    import_map: None,
    // Like `deno eval`, `eval` runs with all permissions.
    allow_all: is_eval,
    permissions: PermissionsOptions {
      // Prompt for missing permissions on a terminal (`--no-prompt` and
      // `DENO_NO_PROMPT=1` turn that off); without one they are denied.
      prompt: std::env::var("DENO_NO_PROMPT").as_deref() != Ok("1"),
      ..PermissionsOptions::default()
    },
    location: None,
    certs: Vec::new(),
    unsafely_ignore_certificate_errors: None,
    unstable: Vec::new(),
    // `DENO_V8_FLAGS=--flag1,--flag2`; `--v8-flags` come after.
    v8_flags: std::env::var("DENO_V8_FLAGS")
      .map(|list| {
        list
          .split(',')
          .filter(|f| !f.is_empty())
          .map(String::from)
          .collect()
      })
      .unwrap_or_default(),
    coverage_dir: std::env::var("NODE_V8_COVERAGE")
      .ok()
      .filter(|d| !d.is_empty()),
    seed: None,
    enable_testing_features: false,
    log_level: None,
    permission_flags_after_script: false,
    eval: None,
  };
  while args.first().is_some_and(|a| a.starts_with('-') && a != "-") {
    let arg = args.remove(0);
    if arg == "-h" || arg == "--help" {
      return Ok(Command::Help);
    }
    if arg == "-V" || arg == "-v" || arg == "--version" {
      return Ok(Command::Version);
    }
    if is_eval && (arg == "-p" || arg == "--print") {
      print = true;
    } else if arg == "--allow-all" {
      flags.allow_all = true;
    } else if let Some(path) = value(&arg, "--import-map", &mut args)? {
      flags.import_map = Some(path);
    } else if let Some(url) = value(&arg, "--location", &mut args)? {
      flags.location = Some(url);
    } else if let Some(path) = value(&arg, "--cert", &mut args)? {
      flags.certs.push(path);
    } else if let Some(list) = value(&arg, "--v8-flags", &mut args)? {
      flags
        .v8_flags
        .extend(list.split(',').filter(|f| !f.is_empty()).map(String::from));
    } else if let Some(dir) = value(&arg, "--coverage", &mut args)? {
      flags.coverage_dir = Some(dir);
    } else if let Some(seed) = value(&arg, "--seed", &mut args)? {
      let seed = seed
        .parse::<u64>()
        .map_err(|e| format!("invalid value `{seed}` for `--seed`: {e}"))?;
      flags.seed = Some(seed);
      flags.v8_flags.push(format!("--random-seed={seed}"));
    } else if arg == "--unsafe-proto" {
      // The stable name of `--unstable-unsafe-proto`.
      flags.unstable.push("unsafe-proto");
    } else if arg == "--unsafely-ignore-certificate-errors" {
      flags.unsafely_ignore_certificate_errors = Some(Vec::new());
    } else if let Some(hosts) =
      arg.strip_prefix("--unsafely-ignore-certificate-errors=")
    {
      flags.unsafely_ignore_certificate_errors =
        Some(hosts.split(',').map(String::from).collect());
    } else if arg == "--enable-testing-features-do-not-use" {
      flags.enable_testing_features = true;
    } else if let Some(name) = arg.strip_prefix("--unstable-") {
      let feature = deno_runtime::UNSTABLE_FEATURES
        .iter()
        .find(|f| f.name == name)
        .ok_or_else(|| format!("unknown flag `{arg}`"))?;
      flags.unstable.push(feature.name);
    } else if arg == "--no-prompt" {
      flags.permissions.prompt = false;
    } else if matches!(arg.as_str(), "--no-lock" | "--no-config" | "--no-check")
    {
      // Accepted for compatibility with scripts written for `deno`.
    } else if arg == "-q" || arg == "--quiet" {
      flags.log_level = Some(log::Level::Error);
    } else if let Some(level) =
      value(&arg, "--log-level", &mut args)?.or(value(&arg, "-L", &mut args)?)
    {
      flags.log_level = Some(parse_log_level(&level)?);
    } else if let Some(rest) = arg.strip_prefix("--allow-") {
      // `--allow-<kind>[=a,b,c]`; no value allows everything of that kind.
      let (kind, list) = split_list(rest);
      set_allow(&mut flags.permissions, kind, list)
        .map_err(|_| format!("unknown flag `{arg}`"))?;
    } else if let Some(rest) = arg.strip_prefix("--deny-") {
      let (kind, list) = split_list(rest);
      set_deny(&mut flags.permissions, kind, list)
        .map_err(|_| format!("unknown flag `{arg}`"))?;
    } else if let Some(rest) = arg.strip_prefix("--ignore-") {
      // Reads/env vars that are not allowed look absent instead of failing.
      let (kind, list) = split_list(rest);
      match kind {
        "read" => flags.permissions.ignore_read = Some(list),
        "env" => flags.permissions.ignore_env = Some(list),
        _ => return Err(format!("unknown flag `{arg}`")),
      }
    } else if is_short_cluster(&arg) {
      // `-R`, `-RW`, `-RNE=a,b` (the value belongs to the last letter).
      let (letters, list) = split_list(&arg[1..]);
      let last = letters.len() - 1;
      for (i, letter) in letters.chars().enumerate() {
        let list = if i == last { list.clone() } else { Vec::new() };
        match letter {
          'A' => {
            flags.allow_all = true;
            Ok(())
          }
          'R' => set_allow(&mut flags.permissions, "read", list),
          'W' => set_allow(&mut flags.permissions, "write", list),
          'N' => set_allow(&mut flags.permissions, "net", list),
          'E' => set_allow(&mut flags.permissions, "env", list),
          'S' => set_allow(&mut flags.permissions, "sys", list),
          'I' => set_allow(&mut flags.permissions, "import", list),
          _ => unreachable!(),
        }
        .expect("known permission kind");
      }
    } else {
      return Err(format!("unknown flag `{arg}`"));
    }
  }
  if args.is_empty() {
    return Err(
      if is_eval {
        "missing code to evaluate"
      } else {
        "missing script to run"
      }
      .to_string(),
    );
  }
  flags.entry = args.remove(0);
  if !is_eval && flags.entry == "-" {
    // `run -`: the program comes from stdin.
    let mut code = String::new();
    std::io::Read::read_to_string(&mut std::io::stdin(), &mut code)
      .map_err(|e| format!("reading the script from stdin: {e}"))?;
    flags.eval = Some(code);
    flags.entry = "$deno$stdin.mts".to_string();
  }
  if is_eval {
    let code = std::mem::take(&mut flags.entry);
    flags.eval = Some(if print {
      format!("console.log({code})")
    } else {
      code
    });
    flags.entry = "$deno$eval.mts".to_string();
  }
  flags.permission_flags_after_script = !is_eval
    && args.iter().any(|a| {
      a == "-A" || a.starts_with("--allow-") || a.starts_with("--deny-")
    });
  flags.script_args = args;
  if flags.allow_all && has_deny_or_ignore(&flags.permissions) {
    // `-A` with `--deny-*`: allow everything, minus what is denied.
    let p = &mut flags.permissions;
    for allow in [
      &mut p.allow_read,
      &mut p.allow_write,
      &mut p.allow_net,
      &mut p.allow_env,
      &mut p.allow_run,
      &mut p.allow_sys,
      &mut p.allow_ffi,
      &mut p.allow_import,
    ] {
      allow.get_or_insert_with(Vec::new);
    }
    flags.allow_all = false;
  }
  Ok(Command::Run(flags))
}

fn parse_log_level(level: &str) -> Result<log::Level, String> {
  match level {
    "trace" => Ok(log::Level::Trace),
    "debug" => Ok(log::Level::Debug),
    "info" => Ok(log::Level::Info),
    "warn" => Ok(log::Level::Warn),
    "error" => Ok(log::Level::Error),
    _ => Err(format!(
      "invalid log level `{level}` (expected trace, debug, info, warn or error)"
    )),
  }
}

/// Matches `--name=value` and `--name value`; returns the value if `arg` is
/// that flag.
fn value(
  arg: &str,
  name: &str,
  rest: &mut Vec<String>,
) -> Result<Option<String>, String> {
  if arg == name {
    if rest.is_empty() {
      return Err(format!("`{name}` needs a value"));
    }
    return Ok(Some(rest.remove(0)));
  }
  Ok(
    arg
      .strip_prefix(name)
      .and_then(|r| r.strip_prefix('='))
      .map(String::from),
  )
}

/// Splits `a=x,y` into `("a", ["x", "y"])`; without `=` the list is empty.
fn split_list(arg: &str) -> (&str, Vec<String>) {
  match arg.split_once('=') {
    Some((name, v)) => (name, v.split(',').map(String::from).collect()),
    None => (arg, Vec::new()),
  }
}

fn set_allow(
  p: &mut PermissionsOptions,
  kind: &str,
  list: Vec<String>,
) -> Result<(), ()> {
  match kind {
    "read" => p.allow_read = Some(list),
    "write" => p.allow_write = Some(list),
    "net" => p.allow_net = Some(list),
    "env" => p.allow_env = Some(list),
    "run" => p.allow_run = Some(list),
    "sys" => p.allow_sys = Some(list),
    "ffi" => p.allow_ffi = Some(list),
    "import" => p.allow_import = Some(list),
    _ => return Err(()),
  }
  Ok(())
}

fn set_deny(
  p: &mut PermissionsOptions,
  kind: &str,
  list: Vec<String>,
) -> Result<(), ()> {
  match kind {
    "read" => p.deny_read = Some(list),
    "write" => p.deny_write = Some(list),
    "net" => p.deny_net = Some(list),
    "env" => p.deny_env = Some(list),
    "run" => p.deny_run = Some(list),
    "sys" => p.deny_sys = Some(list),
    "ffi" => p.deny_ffi = Some(list),
    "import" => p.deny_import = Some(list),
    _ => return Err(()),
  }
  Ok(())
}

/// `-A`, `-R`, `-RW`, `-RNE=a,b`: single-dash clusters of permission letters.
fn is_short_cluster(arg: &str) -> bool {
  let Some(rest) = arg.strip_prefix('-') else {
    return false;
  };
  let (letters, _) = rest.split_once('=').unwrap_or((rest, ""));
  !letters.is_empty() && letters.chars().all(|c| "ARWNESI".contains(c))
}

fn has_deny_or_ignore(p: &PermissionsOptions) -> bool {
  [
    &p.deny_read,
    &p.deny_write,
    &p.deny_net,
    &p.deny_env,
    &p.deny_run,
    &p.deny_sys,
    &p.deny_ffi,
    &p.deny_import,
    &p.ignore_read,
    &p.ignore_env,
  ]
  .iter()
  .any(|list| list.is_some())
}
