// Copyright 2018-2026 the Deno authors. MIT license.

//! Argument parsing for `de-runtime run`.

use std::net::IpAddr;
use std::net::SocketAddr;
use std::net::ToSocketAddrs;

use deno_runtime::deno_inspector_server::InspectPublishUid;
use deno_runtime::deno_permissions::PermissionsOptions;

pub const USAGE: &str = "\
de-runtime: a minimal JavaScript/TypeScript runtime

USAGE:
    de-runtime run [OPTIONS] <FILE|URL|-> [ARGS...]     (`-` reads the script from stdin)
    de-runtime eval [-p] [OPTIONS] <CODE> [ARGS...]    (all permissions allowed)
    de-runtime test [OPTIONS] <FILE|DIR>...            (runs the Deno.test cases; no prompts)

OPTIONS:
    -A, --allow-all              Allow all permissions
    -R, --allow-read[=<PATHS>]   Allow file system read access
    -W, --allow-write[=<PATHS>]  Allow file system write access
    -N, --allow-net[=<HOSTS>]    Allow network access
    -E, --allow-env[=<VARS>]     Allow access to environment variables
        --allow-run[=<PROGS>]    Allow running subprocesses
    -S, --allow-sys[=<APIS>]     Allow access to system information
    -I, --allow-import[=<HOSTS>] Allow importing remote modules
                                 (short flags can be combined: -RW, -RNE=HOME;
                                 repeated flags add up: -R=a -R=b is -R=a,b)
        --deny-<kind>[=<LIST>]   Deny a kind of access (read, write, net, env, run, sys,
                                 import); takes precedence over --allow-* and -A
                                 (`--allow-ffi` and `--deny-ffi` are rejected: de-runtime
                                 does not include FFI)
        --ignore-read[=<PATHS>], --ignore-env[=<VARS>]
                                 Make denied reads/env vars look absent
        --import-map=<FILE>      Load an import map
        --location=<URL>         Value of `globalThis.location`
        --cert=<FILE>            Trust the CA certificates in a PEM file (repeatable;
                                 replaces DENO_CERT)
        --unsafely-ignore-certificate-errors[=<HOSTS>]
                                 Skip TLS certificate verification
        --unstable-<FEATURE>     Enable an unstable feature: net, worker-options, vsock,
                                 raw-imports, no-legacy-abort, unsafe-proto (the
                                 flags of features de-runtime does not include are
                                 rejected)
        --unsafe-proto           Enable `Object.prototype.__proto__`
                                 (same as --unstable-unsafe-proto)
        --seed=<NUMBER>          Seed `Math.random()` and `crypto.getRandomValues()`
        --v8-flags=<FLAGS>       Comma-separated V8 flags (appended after DENO_V8_FLAGS)
        --coverage[=<DIR>]       Collect V8 JavaScript coverage of the script and its local
                                 modules into DIR (default: coverage/; also set by
                                 DENO_COVERAGE_DIR)
        --inspect[=<HOST:PORT>]  Serve the Chrome DevTools Protocol on HOST:PORT (default:
                                 127.0.0.1:9229; port 0 picks a free port). Whoever can
                                 connect to it controls the process
        --inspect-brk[=<HOST:PORT>]
                                 --inspect, then wait for a debugger and break at the
                                 start of the script
        --inspect-wait[=<HOST:PORT>]
                                 --inspect, then wait for a debugger before running the
                                 script
        --inspect-publish-uid=<stderr,http>
                                 Where the debugger URL is published: on stderr and/or
                                 at http://HOST:PORT/json (default: both)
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
        --filter=<TEXT|/REGEX/>  (test) Run the tests whose name contains TEXT or matches REGEX
    -h, --help                   Print help
    -V, -v, --version            Print version

ENVIRONMENT:
    DE_RUNTIME_DIR                 Cache directory for remote modules. Default:
                                   $XDG_CACHE_HOME/de-runtime if XDG_CACHE_HOME is an
                                   absolute path, else ~/.cache/de-runtime (an error
                                   when neither is available)
    DENO_CERT                      PEM file of extra CA certificates, used when no
                                   --cert is given
    DENO_V8_FLAGS                  Comma-separated V8 flags (before --v8-flags)
    DENO_COVERAGE_DIR              Directory --coverage writes to without a <DIR>
    DENO_PERMISSION_BROKER_PATH    Unix socket of a permission broker
    DENO_NO_PROMPT                 `1`: same as --no-prompt
";

/// The V8 flags `deno` sets for `run` and `eval` (its
/// `get_default_v8_flags`), before `DENO_V8_FLAGS` and `--v8-flags`.
pub const DEFAULT_V8_FLAGS: &[&str] = &[
  "--stack-size=1024",
  "--external-memory-max-reasonable-size=0",
];

/// `--unstable-*` features whose functionality de-runtime does not include,
/// with what that is. They are rejected rather than silently accepted. Every
/// other name in `deno_runtime::UNSTABLE_FEATURES` is accepted: it either
/// gates an API (net, worker-options, vsock, raw-imports, no-legacy-abort,
/// unsafe-proto) or is a no-op upstream as well (broadcast-channel, fs, http,
/// process, temporal, subdomain-wildcards; lazy-dynamic-imports, which is how
/// the loader always works).
const REMOVED_UNSTABLE_FEATURES: &[(&str, &str)] = &[
  ("bare-node-builtins", "Node.js built-in modules"),
  ("bundle", "`Deno.bundle()`"),
  ("byonm", "npm packages"),
  ("cron", "`Deno.cron()`"),
  ("detect-cjs", "CommonJS modules"),
  ("ffi", "FFI"),
  ("kv", "Deno KV"),
  ("lockfile-v5", "lockfiles"),
  ("node-globals", "Node.js globals"),
  ("npm-lazy-caching", "npm packages"),
  ("otel", "OpenTelemetry"),
  ("sloppy-imports", "sloppy imports"),
  ("tsgo", "a type checker"),
  ("webgpu", "WebGPU"),
];

/// The options of `test`.
#[derive(Default)]
pub struct TestFlags {
  /// `--filter`: run the tests whose name contains it (or matches it, as `/regex/`).
  pub filter: Option<String>,
  /// The test files, URLs and directories (searched for test modules).
  pub files: Vec<String>,
}

pub struct RunFlags {
  pub entry: String,
  /// `test`: run the `Deno.test` cases of `entry`.
  pub test: Option<TestFlags>,
  pub script_args: Vec<String>,
  pub import_map: Option<String>,
  pub allow_all: bool,
  pub permissions: PermissionsOptions,
  pub location: Option<String>,
  /// PEM files with extra root certificates (`--cert`, else `DENO_CERT`).
  pub certs: Vec<String>,
  /// `Some(vec![])` skips verification for every host.
  pub unsafely_ignore_certificate_errors: Option<Vec<String>>,
  /// Names of the enabled `--unstable-*` features.
  pub unstable: Vec<&'static str>,
  pub v8_flags: Vec<String>,
  /// `--coverage`/`DENO_COVERAGE_DIR`: where to write V8 coverage JSON.
  pub coverage_dir: Option<String>,
  /// `--seed`: seeds `Math.random()` (V8's `--random-seed`) and `crypto`.
  pub seed: Option<u64>,
  /// `--inspect`, `--inspect-brk`, `--inspect-wait`: the address of the
  /// inspector server. As upstream, the server listens on the first of them
  /// that is given, in that order.
  pub inspect: Option<SocketAddr>,
  pub inspect_brk: Option<SocketAddr>,
  pub inspect_wait: Option<SocketAddr>,
  pub inspect_publish_uid: InspectPublishUid,
  pub enable_testing_features: bool,
  /// `-L`/`-q`; `None` is `info`.
  pub log_level: Option<log::Level>,
  /// A script argument looks like a permission flag (`run main.js --allow-net`).
  pub permission_flags_after_script: bool,
  /// `eval`: the source to run instead of loading `entry`.
  pub eval: Option<String>,
}

impl RunFlags {
  /// `--v8-flags=--help` (or `DENO_V8_FLAGS`): V8 prints its flags.
  pub fn v8_help(&self) -> bool {
    self
      .v8_flags
      .iter()
      .any(|flag| flag == "--help" || flag == "-help")
  }

  /// Where the inspector server listens, if an `--inspect*` flag is given.
  pub fn inspector_address(&self) -> Option<SocketAddr> {
    self.inspect.or(self.inspect_brk).or(self.inspect_wait)
  }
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

/// Parses the arguments (without the program name), reading the environment
/// variables that stand in for flags from the process environment.
pub fn parse(args: Vec<String>) -> Result<Command, String> {
  parse_with_env(args, |name| std::env::var(name).ok())
}

/// [`parse`] with the environment variables looked up by `env`.
fn parse_with_env(
  mut args: Vec<String>,
  env: impl Fn(&str) -> Option<String>,
) -> Result<Command, String> {
  if args.is_empty() {
    return Ok(Command::Help);
  }
  let mut is_eval = false;
  let mut is_test = false;
  let mut print = false;
  match args.remove(0).as_str() {
    "-h" | "--help" | "help" => return Ok(Command::Help),
    "-V" | "-v" | "--version" | "version" => return Ok(Command::Version),
    "run" => {}
    "eval" => is_eval = true,
    "test" => is_test = true,
    other => return Err(format!("unknown subcommand `{other}`")),
  }

  let mut flags = RunFlags {
    entry: String::new(),
    test: is_test.then(TestFlags::default),
    script_args: Vec::new(),
    import_map: None,
    // Like `deno eval`, `eval` runs with all permissions.
    allow_all: is_eval,
    permissions: PermissionsOptions {
      // Prompt for missing permissions on a terminal (`--no-prompt` and
      // `DENO_NO_PROMPT=1` turn that off); without one they are denied.
      // `test` never prompts: a test must not wait for an answer.
      prompt: !is_test && env("DENO_NO_PROMPT").as_deref() != Some("1"),
      ..PermissionsOptions::default()
    },
    location: None,
    certs: Vec::new(),
    unsafely_ignore_certificate_errors: None,
    unstable: Vec::new(),
    // `DENO_V8_FLAGS=--flag1,--flag2`; `--v8-flags` come after.
    v8_flags: env("DENO_V8_FLAGS")
      .map(|list| {
        list
          .split(',')
          .filter(|f| !f.is_empty())
          .map(String::from)
          .collect()
      })
      .unwrap_or_default(),
    coverage_dir: env("DENO_COVERAGE_DIR").filter(|d| !d.is_empty()),
    seed: None,
    inspect: None,
    inspect_brk: None,
    inspect_wait: None,
    inspect_publish_uid: InspectPublishUid::default(),
    enable_testing_features: false,
    log_level: None,
    permission_flags_after_script: false,
    eval: None,
  };
  // `-A`/`--allow-all` given explicitly (`eval` allows everything anyway).
  let mut allow_all_flag = false;
  while args.first().is_some_and(|a| a.starts_with('-') && a != "-") {
    let arg = args.remove(0);
    if arg == "--" {
      // `run -- <script>`: the flags end here, even when the script starts
      // with a `-`.
      break;
    }
    if arg == "-h" || arg == "--help" {
      return Ok(Command::Help);
    }
    if arg == "-V" || arg == "-v" || arg == "--version" {
      return Ok(Command::Version);
    }
    if is_eval && (arg == "-p" || arg == "--print") {
      print = true;
    } else if arg == "--allow-all" {
      allow_all_flag = true;
    } else if is_test && let Some(filter) = value(&arg, "--filter", &mut args)?
    {
      flags.test.get_or_insert_default().filter = Some(filter);
    } else if let Some(path) = value(&arg, "--import-map", &mut args)? {
      flags.import_map = Some(path);
    } else if let Some(url) = value(&arg, "--location", &mut args)? {
      flags.location = Some(url);
    } else if let Some(path) = value(&arg, "--cert", &mut args)? {
      flags.certs.push(path);
    } else if let Some(list) = value_eq(&arg, "--v8-flags") {
      // As upstream, only `--v8-flags=<FLAGS>` carries a value: a bare
      // `--v8-flags` adds nothing instead of taking the script for one.
      if let Some(list) = list {
        flags
          .v8_flags
          .extend(list.split(',').filter(|f| !f.is_empty()).map(String::from));
      }
    } else if let Some(dir) = value_eq(&arg, "--coverage") {
      // `--coverage=<DIR>`, or `coverage/` for a bare `--coverage`.
      flags.coverage_dir = Some(
        dir
          .filter(|dir| !dir.is_empty())
          .unwrap_or_else(|| "coverage".to_string()),
      );
    } else if let Some(seed) = value(&arg, "--seed", &mut args)? {
      let seed = seed
        .parse::<u64>()
        .map_err(|e| format!("invalid value `{seed}` for `--seed`: {e}"))?;
      flags.seed = Some(seed);
      flags.v8_flags.push(format!("--random-seed={seed}"));
    } else if let Some(addr) = value_eq(&arg, "--inspect") {
      flags.inspect = Some(inspector_address(addr)?);
    } else if let Some(addr) = value_eq(&arg, "--inspect-brk") {
      flags.inspect_brk = Some(inspector_address(addr)?);
    } else if let Some(addr) = value_eq(&arg, "--inspect-wait") {
      flags.inspect_wait = Some(inspector_address(addr)?);
    } else if let Some(list) = value(&arg, "--inspect-publish-uid", &mut args)?
    {
      // As upstream, unknown entries are ignored.
      let list: Vec<&str> = list.split(',').map(str::trim).collect();
      flags.inspect_publish_uid = InspectPublishUid {
        console: list.iter().any(|p| matches!(*p, "stderr" | "console")),
        http: list.contains(&"http"),
      };
    } else if arg == "--unsafe-proto" {
      // The stable name of `--unstable-unsafe-proto`.
      flags.unstable.push("unsafe-proto");
    } else if let Some(rest) =
      arg.strip_prefix("--unsafely-ignore-certificate-errors")
      && (rest.is_empty() || rest.starts_with('='))
    {
      let (_, hosts) = split_list(rest);
      append(&mut flags.unsafely_ignore_certificate_errors, hosts);
    } else if arg == "--enable-testing-features-do-not-use" {
      flags.enable_testing_features = true;
    } else if let Some(name) = arg.strip_prefix("--unstable-") {
      flags.unstable.push(unstable_feature(name)?);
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
      // A permission for an API de-runtime does not include is rejected, like
      // the `--unstable-*` flag of its feature, instead of granting what no
      // code can use.
      if kind == "ffi" {
        return Err(
          "`--allow-ffi` is not available: de-runtime does not include FFI"
            .to_string(),
        );
      }
      set_allow(&mut flags.permissions, kind, list)
        .map_err(|_| format!("unknown flag `{arg}`"))?;
    } else if let Some(rest) = arg.strip_prefix("--deny-") {
      let (kind, list) = split_list(rest);
      if kind == "ffi" {
        return Err(
          "`--deny-ffi` is not available: de-runtime does not include FFI"
            .to_string(),
        );
      }
      set_deny(&mut flags.permissions, kind, list)
        .map_err(|_| format!("unknown flag `{arg}`"))?;
    } else if let Some(rest) = arg.strip_prefix("--ignore-") {
      // Reads/env vars that are not allowed look absent instead of failing.
      let (kind, list) = split_list(rest);
      match kind {
        "read" => append(&mut flags.permissions.ignore_read, list),
        "env" => append(&mut flags.permissions.ignore_env, list),
        _ => return Err(format!("unknown flag `{arg}`")),
      }
    } else if is_short_cluster(&arg) {
      // `-R`, `-RW`, `-RNE=a,b` (the value belongs to the last letter).
      let (letters, list) = split_list(&arg[1..]);
      if !list.is_empty() && letters.ends_with('A') {
        // `-A=foo` used to be accepted and its value ignored. (In `-AR=a` the
        // value is R's.)
        return Err("`-A` does not take a value".to_string());
      }
      let last = letters.len() - 1;
      for (i, letter) in letters.chars().enumerate() {
        let list = if i == last { list.clone() } else { Vec::new() };
        match letter {
          'A' => {
            allow_all_flag = true;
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
  if is_test
    && (flags.inspect.is_some()
      || flags.inspect_brk.is_some()
      || flags.inspect_wait.is_some())
  {
    return Err("`test` does not support the --inspect flags".to_string());
  }
  if allow_all_flag {
    if !is_eval && let Some(flag) = first_allow_flag(&flags.permissions) {
      // As upstream: `-A` and `--allow-<kind>` contradict each other.
      return Err(format!("--allow-all conflicts with {flag}"));
    }
    flags.allow_all = true;
  }
  if args.is_empty() {
    if flags.v8_help() {
      // As upstream, `--v8-flags=--help` lists V8's flags without a script
      // (`main` exits once V8 has printed them).
      return Ok(Command::Run(flags));
    }
    return Err(
      if is_eval {
        "missing code to evaluate"
      } else if is_test {
        "missing test file"
      } else {
        "missing script to run"
      }
      .to_string(),
    );
  }
  if is_test {
    // Every argument is a test file or directory; flags go before them.
    if let Some(flag) = args.iter().find(|a| a.starts_with('-')) {
      return Err(if flag == "-" {
        "`test` does not read the test file from stdin".to_string()
      } else {
        format!("unknown flag `{flag}` (flags go before the test files)")
      });
    }
    flags.entry.clone_from(&args[0]);
    flags.test.get_or_insert_default().files = std::mem::take(&mut args);
  } else {
    flags.entry = args.remove(0);
  }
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
  // As upstream: warn only when no permission was granted before the script
  // and one was given after it, where the runtime takes it for a script arg.
  let granted =
    flags.allow_all || first_allow_flag(&flags.permissions).is_some();
  flags.permission_flags_after_script =
    !is_eval && !granted && args.iter().any(|a| is_permission_flag(a));
  flags.script_args = args;
  if flags.certs.is_empty() {
    // As upstream, `--cert` replaces `DENO_CERT` rather than adding to it.
    flags
      .certs
      .extend(env("DENO_CERT").filter(|path| !path.is_empty()));
  }
  if flags.certs.iter().any(|c| c.starts_with("base64:")) {
    return Err(
      "`base64:` certificate data (--cert, DENO_CERT) is not supported: pass a PEM file"
        .to_string(),
    );
  }
  if flags.allow_all && has_deny_or_ignore(&flags.permissions) {
    // `-A` (or `eval`) with `--deny-*`: allow everything, minus what is
    // denied.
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
      *allow = Some(Vec::new());
    }
    flags.allow_all = false;
  }
  Ok(Command::Run(flags))
}

/// The feature of `--unstable-<name>`, or why it is not accepted.
fn unstable_feature(name: &str) -> Result<&'static str, String> {
  if let Some((_, what)) =
    REMOVED_UNSTABLE_FEATURES.iter().find(|f| f.0 == name)
  {
    return Err(format!(
      "`--unstable-{name}` is not available: de-runtime does not include {what}"
    ));
  }
  deno_runtime::UNSTABLE_FEATURES
    .iter()
    .find(|f| f.name == name)
    .map(|f| f.name)
    .ok_or_else(|| format!("unknown flag `--unstable-{name}`"))
}

/// The value of `--inspect[=<ADDR>]` (upstream's `parse_socket_addr`): a
/// bare flag is 127.0.0.1:9229; a port (`9229`, `:9229`), an IP address or a
/// host name each take the default for what they leave out. Host names are
/// resolved, preferring IPv4 (as Node).
fn inspector_address(value: Option<String>) -> Result<SocketAddr, String> {
  const DEFAULT_HOST: IpAddr = IpAddr::V4(std::net::Ipv4Addr::LOCALHOST);
  const DEFAULT_PORT: u16 = 9229;

  fn parse_port(port: &str) -> Result<u16, String> {
    if port.is_empty() {
      return Ok(DEFAULT_PORT);
    }
    port
      .parse()
      .map_err(|_| format!("Invalid inspector port '{port}'"))
  }

  fn resolve_host(host: &str) -> Result<IpAddr, String> {
    if let Ok(ip) = host.parse() {
      return Ok(ip);
    }
    let addrs = (host, 0u16)
      .to_socket_addrs()
      .map_err(|e| format!("Invalid inspector host '{host}': {e}"))?
      .collect::<Vec<_>>();
    addrs
      .iter()
      .find(|a| a.is_ipv4())
      .or_else(|| addrs.first())
      .map(|a| a.ip())
      .ok_or_else(|| format!("Could not resolve inspector host '{host}'"))
  }

  let Some(s) = value else {
    return Ok(SocketAddr::new(DEFAULT_HOST, DEFAULT_PORT));
  };
  if s.is_empty() {
    return Err("Inspector address cannot be empty".to_string());
  }
  // `ip:port`, `[v6]:port` or a bare IPv6 address. (Upstream checks for
  // `:port` first, which takes `::1` for the port `:1`.)
  if let Ok(addr) = s.parse() {
    return Ok(addr);
  }
  if let Ok(ip @ IpAddr::V6(_)) = s.parse() {
    return Ok(SocketAddr::new(ip, DEFAULT_PORT));
  }
  if let Some(port) = s.strip_prefix(':') {
    return Ok(SocketAddr::new(DEFAULT_HOST, parse_port(port)?));
  }
  if s.contains(':') {
    let (host, port) = s.rsplit_once(':').expect("contains ':'");
    return Ok(SocketAddr::new(resolve_host(host)?, parse_port(port)?));
  }
  if s.chars().all(|c| c.is_ascii_digit()) {
    return Ok(SocketAddr::new(DEFAULT_HOST, parse_port(&s)?));
  }
  Ok(SocketAddr::new(resolve_host(&s)?, DEFAULT_PORT))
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

/// Matches `--name=value` and a bare `--name` only: the flags upstream
/// defines with `require_equals` never take the next argument, which is the
/// script.
fn value_eq(arg: &str, name: &str) -> Option<Option<String>> {
  if arg == name {
    return Some(None);
  }
  let value = arg.strip_prefix(name)?.strip_prefix('=')?;
  Some(Some(value.to_string()))
}

/// Splits `a=x,y` into `("a", ["x", "y"])`; without `=` the list is empty.
fn split_list(arg: &str) -> (&str, Vec<String>) {
  match arg.split_once('=') {
    Some((name, v)) => (name, v.split(',').map(String::from).collect()),
    None => (arg, Vec::new()),
  }
}

/// Expands a bare port (`:8080`) into the local hosts on that port, as
/// upstream does: `0.0.0.0:8080`, `127.0.0.1:8080` and `localhost:8080`.
fn expand_bare_ports(list: Vec<String>) -> Vec<String> {
  let mut out = Vec::with_capacity(list.len());
  for entry in list {
    if let Some(port) = entry.strip_prefix(':')
      && port.parse::<u16>().is_ok()
    {
      for host in ["0.0.0.0", "127.0.0.1", "localhost"] {
        out.push(format!("{host}:{port}"));
      }
    } else {
      out.push(entry);
    }
  }
  out
}

/// Adds the values of one occurrence of a list flag. As upstream, the values
/// of repeated flags add up, and an occurrence without a value adds nothing:
/// the flag means "everything" only if no occurrence has a value.
fn append(field: &mut Option<Vec<String>>, list: Vec<String>) {
  field.get_or_insert_with(Vec::new).extend(list);
}

fn set_allow(
  p: &mut PermissionsOptions,
  kind: &str,
  mut list: Vec<String>,
) -> Result<(), ()> {
  let field = match kind {
    "read" => &mut p.allow_read,
    "write" => &mut p.allow_write,
    "net" => {
      // As upstream, `--allow-net=:8080` means the local hosts on that port.
      list = expand_bare_ports(list);
      &mut p.allow_net
    }
    "env" => &mut p.allow_env,
    "run" => &mut p.allow_run,
    "sys" => &mut p.allow_sys,
    "import" => &mut p.allow_import,
    _ => return Err(()),
  };
  append(field, list);
  Ok(())
}

fn set_deny(
  p: &mut PermissionsOptions,
  kind: &str,
  mut list: Vec<String>,
) -> Result<(), ()> {
  let field = match kind {
    "read" => &mut p.deny_read,
    "write" => &mut p.deny_write,
    "net" => {
      list = expand_bare_ports(list);
      &mut p.deny_net
    }
    "env" => &mut p.deny_env,
    "run" => &mut p.deny_run,
    "sys" => &mut p.deny_sys,
    "import" => &mut p.deny_import,
    _ => return Err(()),
  };
  append(field, list);
  Ok(())
}

/// The first `--allow-<kind>` flag given, in upstream's order.
fn first_allow_flag(p: &PermissionsOptions) -> Option<&'static str> {
  [
    ("--allow-read", &p.allow_read),
    ("--allow-write", &p.allow_write),
    ("--allow-net", &p.allow_net),
    ("--allow-env", &p.allow_env),
    ("--allow-run", &p.allow_run),
    ("--allow-sys", &p.allow_sys),
    ("--allow-import", &p.allow_import),
  ]
  .into_iter()
  .find(|(_, list)| list.is_some())
  .map(|(flag, _)| flag)
}

/// `-A`, `-R`, `-RW`, `-RNE=a,b`: single-dash clusters of permission letters.
fn is_short_cluster(arg: &str) -> bool {
  let Some(rest) = arg.strip_prefix('-') else {
    return false;
  };
  let (letters, _) = rest.split_once('=').unwrap_or((rest, ""));
  !letters.is_empty() && letters.chars().all(|c| "ARWNESI".contains(c))
}

/// Whether `arg` looks like a permission flag: what the warning about flags
/// after the script argument is about.
fn is_permission_flag(arg: &str) -> bool {
  arg.starts_with("--allow-")
    || arg.starts_with("--deny-")
    || is_short_cluster(arg)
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

#[cfg(test)]
mod tests {
  use super::*;

  fn parse_env(
    args: &[&str],
    env: &[(&str, &str)],
  ) -> Result<RunFlags, String> {
    let args = args.iter().map(|a| a.to_string()).collect();
    let env: Vec<(String, String)> = env
      .iter()
      .map(|(k, v)| (k.to_string(), v.to_string()))
      .collect();
    match parse_with_env(args, |name| {
      env.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone())
    })? {
      Command::Run(flags) => Ok(flags),
      _ => panic!("not a run command"),
    }
  }

  fn run(args: &[&str]) -> Result<RunFlags, String> {
    parse_env(args, &[])
  }

  fn list(values: &[&str]) -> Option<Vec<String>> {
    Some(values.iter().map(|v| v.to_string()).collect())
  }

  #[test]
  fn repeated_flags_add_up() {
    let f = run(&[
      "run",
      "--allow-read=/a",
      "--allow-read=/b,/c",
      "-R=/d",
      "--deny-net=a.com",
      "--deny-net=b.com",
      "--ignore-env=X",
      "--ignore-env=Y",
      "--unsafely-ignore-certificate-errors=h1",
      "--unsafely-ignore-certificate-errors=h2",
      "-RW=/w1",
      "-W=/w2",
      "main.js",
    ])
    .unwrap();
    let p = &f.permissions;
    assert_eq!(p.allow_read, list(&["/a", "/b", "/c", "/d"]));
    assert_eq!(p.allow_write, list(&["/w1", "/w2"]));
    assert_eq!(p.deny_net, list(&["a.com", "b.com"]));
    assert_eq!(p.ignore_env, list(&["X", "Y"]));
    assert_eq!(f.unsafely_ignore_certificate_errors, list(&["h1", "h2"]));
  }

  #[test]
  fn bare_flag_adds_nothing_to_a_list() {
    // As upstream: `--allow-read --allow-read=/tmp` allows only /tmp.
    for args in [
      ["run", "--allow-read", "--allow-read=/tmp", "m.js"],
      ["run", "--allow-read=/tmp", "--allow-read", "m.js"],
    ] {
      assert_eq!(run(&args).unwrap().permissions.allow_read, list(&["/tmp"]));
    }
    let f = run(&["run", "-R", "--allow-read", "m.js"]).unwrap();
    assert_eq!(f.permissions.allow_read, list(&[]));
    let f = run(&[
      "run",
      "--unsafely-ignore-certificate-errors",
      "--unsafely-ignore-certificate-errors=h",
      "m.js",
    ])
    .unwrap();
    assert_eq!(f.unsafely_ignore_certificate_errors, list(&["h"]));
    let f = run(&["run", "--unsafely-ignore-certificate-errors", "m.js"]);
    assert_eq!(f.unwrap().unsafely_ignore_certificate_errors, list(&[]));
  }

  #[test]
  fn allow_all_conflicts_with_allow_flags() {
    for (args, flag) in [
      (
        &["run", "-A", "--allow-read=/tmp", "m.js"][..],
        "--allow-read",
      ),
      (&["run", "--allow-read", "-A", "m.js"][..], "--allow-read"),
      (&["run", "-RA", "m.js"][..], "--allow-read"),
      (&["run", "--allow-all", "-N", "m.js"][..], "--allow-net"),
      (
        &["run", "-A", "--allow-import", "m.js"][..],
        "--allow-import",
      ),
      (
        &["run", "-A", "--allow-import", "--allow-env", "m.js"][..],
        "--allow-env",
      ),
    ] {
      assert_eq!(
        run(args).err().as_deref(),
        Some(format!("--allow-all conflicts with {flag}").as_str()),
        "{args:?}"
      );
    }
  }

  #[test]
  fn allow_all_with_deny_or_ignore() {
    let f = run(&["run", "-A", "--deny-net=a.com", "m.js"]).unwrap();
    assert!(!f.allow_all);
    assert_eq!(f.permissions.allow_read, list(&[]));
    assert_eq!(f.permissions.allow_net, list(&[]));
    assert_eq!(f.permissions.deny_net, list(&["a.com"]));
    let f = run(&["run", "-A", "--ignore-env=HOME", "m.js"]).unwrap();
    assert!(!f.allow_all);
    assert_eq!(f.permissions.allow_env, list(&[]));
    let f = run(&["run", "-A", "m.js"]).unwrap();
    assert!(f.allow_all);
    assert_eq!(f.permissions.allow_read, None);
  }

  #[test]
  fn eval_allows_everything() {
    // `eval` implies `-A`: an allow list does not narrow it (as upstream).
    let f = run(&["eval", "-A", "--allow-read=/tmp", "1"]).unwrap();
    assert!(f.allow_all);
    let f = run(&["eval", "--allow-read=/tmp", "--deny-net=a.com", "1"]);
    let f = f.unwrap();
    assert!(!f.allow_all);
    assert_eq!(f.permissions.allow_read, list(&[]));
    assert_eq!(f.permissions.deny_net, list(&["a.com"]));
  }

  #[test]
  fn unstable_features() {
    let f = run(&["run", "--unstable-net", "--unstable-raw-imports", "m.js"]);
    assert_eq!(f.unwrap().unstable, ["net", "raw-imports"]);
    for name in ["temporal", "broadcast-channel", "lazy-dynamic-imports"] {
      let flag = format!("--unstable-{name}");
      assert!(run(&["run", &flag, "m.js"]).is_ok(), "{name}");
    }
    assert_eq!(
      run(&["run", "--unstable-kv", "m.js"]).err().as_deref(),
      Some(
        "`--unstable-kv` is not available: de-runtime does not include Deno KV"
      )
    );
    assert_eq!(
      run(&["run", "--unstable-nope", "m.js"]).err().as_deref(),
      Some("unknown flag `--unstable-nope`")
    );
  }

  #[test]
  fn removed_unstable_features_exist() {
    // A typo or a feature that was renamed upstream would never match.
    for (name, _) in REMOVED_UNSTABLE_FEATURES {
      assert!(
        deno_runtime::UNSTABLE_FEATURES
          .iter()
          .any(|f| f.name == *name),
        "{name}"
      );
    }
  }

  #[test]
  fn deno_cert() {
    let env = [("DENO_CERT", "/env.pem")];
    let f = parse_env(&["run", "m.js"], &env).unwrap();
    assert_eq!(f.certs, ["/env.pem"]);
    // `--cert` replaces it.
    let f = parse_env(&["run", "--cert=/a.pem", "m.js"], &env).unwrap();
    assert_eq!(f.certs, ["/a.pem"]);
    let f = parse_env(&["run", "m.js"], &[("DENO_CERT", "")]).unwrap();
    assert!(f.certs.is_empty());
    let f = parse_env(&["run", "m.js"], &[("DENO_CERT", "base64:AAAA")]);
    assert!(f.err().unwrap().contains("not supported"));
  }

  #[test]
  fn script_args_are_not_flags() {
    let f = run(&["run", "-R", "m.js", "--allow-net", "-A"]).unwrap();
    assert_eq!(f.script_args, ["--allow-net", "-A"]);
    // The permissions were granted before the script: no warning (as
    // upstream).
    assert!(!f.permission_flags_after_script);
    assert!(!f.allow_all);
  }

  #[test]
  fn permission_flags_after_script() {
    for args in [
      &["run", "m.js", "--allow-net"][..],
      &["run", "m.js", "--allow-read=/tmp"][..],
      &["run", "m.js", "--deny-net=a.com"][..],
      &["run", "m.js", "-A"][..],
      &["run", "m.js", "-N"][..],
      &["run", "m.js", "-RW=/tmp"][..],
    ] {
      assert!(run(args).unwrap().permission_flags_after_script, "{args:?}");
    }
    for args in [
      &["run", "m.js"][..],
      // Granted before the script (the case that used to warn as well).
      &["run", "--allow-net", "m.js", "--allow-read"][..],
      &["run", "-R", "m.js", "--allow-net"][..],
      &["run", "-A", "m.js", "--allow-net"][..],
      // Script arguments that are not permission flags.
      &["run", "m.js", "--title", "-h"][..],
    ] {
      assert!(
        !run(args).unwrap().permission_flags_after_script,
        "{args:?}"
      );
    }
  }

  #[test]
  fn ffi_permission_flags_are_rejected() {
    for (args, flag) in [
      (&["run", "--allow-ffi", "m.js"][..], "--allow-ffi"),
      (&["run", "--allow-ffi=/usr/lib", "m.js"][..], "--allow-ffi"),
      (&["run", "--deny-ffi", "m.js"][..], "--deny-ffi"),
      (&["run", "--deny-ffi=/usr/lib", "m.js"][..], "--deny-ffi"),
    ] {
      assert_eq!(
        run(args).err().as_deref(),
        Some(
          format!("`{flag}` is not available: de-runtime does not include FFI")
            .as_str()
        ),
        "{args:?}"
      );
    }
  }

  #[test]
  fn bare_ports_expand_to_local_hosts() {
    let hosts = list(&["0.0.0.0:8080", "127.0.0.1:8080", "localhost:8080"]);
    let f = run(&["run", "-N=:8080", "m.js"]).unwrap();
    assert_eq!(f.permissions.allow_net, hosts);
    let f = run(&["run", "-A", "--deny-net=:8080", "m.js"]).unwrap();
    assert_eq!(f.permissions.deny_net, hosts);
    // Anything else is left as it is.
    let f = run(&["run", "-N=localhost:8080", "m.js"]).unwrap();
    assert_eq!(f.permissions.allow_net, list(&["localhost:8080"]));
    let f = run(&["run", "-N=:not-a-port", "m.js"]).unwrap();
    assert_eq!(f.permissions.allow_net, list(&[":not-a-port"]));
  }

  #[test]
  fn double_dash_ends_the_flags() {
    let f = run(&["run", "--", "m.js", "--allow-net"]).unwrap();
    assert_eq!(f.entry, "m.js");
    assert_eq!(f.script_args, ["--allow-net"]);
    assert!(f.permission_flags_after_script);
    // A script whose name starts with `-` needs it.
    let f = run(&["run", "-A", "--", "-m.js", "x"]).unwrap();
    assert_eq!(f.entry, "-m.js");
    assert_eq!(f.script_args, ["x"]);
    assert_eq!(
      run(&["run", "--"]).err().as_deref(),
      Some("missing script to run")
    );
  }

  #[test]
  fn bare_flags_take_no_value() {
    assert_eq!(
      run(&["run", "-A=foo", "m.js"]).err().as_deref(),
      Some("`-A` does not take a value")
    );
    assert_eq!(
      run(&["run", "-RA=foo", "m.js"]).err().as_deref(),
      Some("`-A` does not take a value")
    );
    // The value belongs to the last letter, here R (and `-A` then conflicts
    // with it, as upstream).
    assert_eq!(
      run(&["run", "-AR=/tmp", "m.js"]).err().as_deref(),
      Some("--allow-all conflicts with --allow-read")
    );
  }

  #[test]
  fn v8_help_needs_no_script() {
    for args in [
      &["run", "--v8-flags=--help"][..],
      &["run", "--v8-flags=-help"][..],
      &["eval", "--v8-flags=--help"][..],
    ] {
      assert!(run(args).unwrap().v8_help(), "{args:?}");
    }
    let f = parse_env(&["run"], &[("DENO_V8_FLAGS", "--help")]).unwrap();
    assert!(f.v8_help());
    assert_eq!(
      run(&["run", "--v8-flags=--jitless"]).err().as_deref(),
      Some("missing script to run")
    );
  }

  #[test]
  fn equals_only_flags_do_not_take_the_script() {
    // As upstream: a bare `--v8-flags` or `--coverage` leaves the script
    // where it is (only `<flag>=<value>` carries a value).
    let f = run(&["run", "--v8-flags", "m.js"]).unwrap();
    assert_eq!(f.entry, "m.js");
    assert!(f.v8_flags.is_empty());
    let f =
      run(&["run", "--v8-flags=--stack-size=2048,--jitless", "m.js"]).unwrap();
    assert_eq!(f.v8_flags, ["--stack-size=2048", "--jitless"]);
    let f = run(&["run", "--coverage", "m.js"]).unwrap();
    assert_eq!(f.entry, "m.js");
    assert_eq!(f.coverage_dir.as_deref(), Some("coverage"));
    let f = run(&["run", "--coverage=cov", "m.js"]).unwrap();
    assert_eq!(f.coverage_dir.as_deref(), Some("cov"));
    // `--coverage=` collects into the default directory, not into `""`.
    let f = run(&["run", "--coverage=", "m.js"]).unwrap();
    assert_eq!(f.coverage_dir.as_deref(), Some("coverage"));
  }

  #[test]
  fn inspect_flags() {
    let addr = |s: &str| s.parse::<SocketAddr>().unwrap();
    let f = run(&["run", "m.js"]).unwrap();
    assert_eq!(f.inspector_address(), None);
    // A bare flag does not take the script for its value.
    let f = run(&["run", "--inspect", "m.js"]).unwrap();
    assert_eq!(f.entry, "m.js");
    assert_eq!(f.inspect, Some(addr("127.0.0.1:9229")));
    for (value, expected) in [
      ("0", "127.0.0.1:0"),
      (":0", "127.0.0.1:0"),
      (":", "127.0.0.1:9229"),
      ("0.0.0.0:1234", "0.0.0.0:1234"),
      ("0.0.0.0", "0.0.0.0:9229"),
      ("[::1]:0", "[::1]:0"),
      ("::1", "[::1]:9229"),
      ("localhost:0", "127.0.0.1:0"),
    ] {
      let arg = format!("--inspect-brk={value}");
      let f = run(&["run", &arg, "m.js"]).unwrap();
      assert_eq!(f.inspect_brk, Some(addr(expected)), "{value}");
      assert_eq!(f.inspector_address(), Some(addr(expected)), "{value}");
    }
    // `--inspect` names the address when it is given with the others.
    let f = run(&[
      "run",
      "--inspect-wait=127.0.0.1:2",
      "--inspect=127.0.0.1:1",
      "m.js",
    ])
    .unwrap();
    assert_eq!(f.inspector_address(), Some(addr("127.0.0.1:1")));
    assert!(f.inspect_wait.is_some());
    for (arg, error) in [
      ("--inspect=", "Inspector address cannot be empty"),
      (
        "--inspect=127.0.0.1:99999",
        "Invalid inspector port '99999'",
      ),
      ("--inspect=:x", "Invalid inspector port 'x'"),
    ] {
      assert_eq!(run(&["run", arg, "m.js"]).err().as_deref(), Some(error));
    }
    let f = run(&["run", "m.js"]).unwrap();
    assert_eq!(f.inspect_publish_uid, InspectPublishUid::default());
    let f = run(&["run", "--inspect-publish-uid=http", "m.js"]).unwrap();
    let uid = InspectPublishUid {
      console: false,
      http: true,
    };
    assert_eq!(f.inspect_publish_uid, uid);
    let f = run(&["run", "--inspect-publish-uid", "stderr, http", "m.js"]);
    assert_eq!(f.unwrap().inspect_publish_uid, InspectPublishUid::default());
  }

  #[test]
  fn coverage_dir_from_env() {
    let env = [("DENO_COVERAGE_DIR", "from-env")];
    let f = parse_env(&["run", "m.js"], &env).unwrap();
    assert_eq!(f.coverage_dir.as_deref(), Some("from-env"));
    // `--coverage` wins over the environment variable.
    let f = parse_env(&["run", "--coverage=cov", "m.js"], &env).unwrap();
    assert_eq!(f.coverage_dir.as_deref(), Some("cov"));
    let f = parse_env(&["run", "m.js"], &[("DENO_COVERAGE_DIR", "")]).unwrap();
    assert_eq!(f.coverage_dir, None);
    // `NODE_V8_COVERAGE` is not read: Node tools set it for their children.
    let f =
      parse_env(&["run", "m.js"], &[("NODE_V8_COVERAGE", "node")]).unwrap();
    assert_eq!(f.coverage_dir, None);
  }

  #[test]
  fn test_subcommand() {
    let f = run(&["test", "--filter=x", "-R", "a_test.ts", "arg"]).unwrap();
    let test = f.test.as_ref().expect("test flags");
    assert_eq!(test.filter.as_deref(), Some("x"));
    assert_eq!(f.entry, "a_test.ts");
    assert_eq!(f.test.as_ref().unwrap().files, ["a_test.ts", "arg"]);
    assert!(f.script_args.is_empty());
    // A test never waits for an answer on the terminal.
    assert!(!f.permissions.prompt);
    let f = run(&["test", "--filter", "y", "a_test.ts"]).unwrap();
    assert_eq!(f.test.unwrap().filter.as_deref(), Some("y"));
    assert!(run(&["run", "m.js"]).unwrap().test.is_none());
    // `--filter` is a flag of `test` only.
    assert!(run(&["run", "--filter=x", "m.js"]).is_err());
    assert_eq!(run(&["test"]).err().as_deref(), Some("missing test file"));
    assert!(run(&["test", "--inspect", "a_test.ts"]).is_err());
    assert!(run(&["test", "-"]).is_err());
    // Flags go before the files.
    let err = run(&["test", "a_test.ts", "--filter=x"]).err();
    assert!(err.unwrap().contains("flags go before the test files"));
  }
}
