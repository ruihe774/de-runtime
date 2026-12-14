// Copyright 2018-2026 the Deno authors. MIT license.

//! Main worker and Web Worker construction.

use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;

use deno_core::CompiledWasmModuleStore;
use deno_core::ModuleSpecifier;
use deno_core::SharedArrayBufferStore;
use deno_core::error::CoreError;
use deno_core::error::CoreErrorKind;
use deno_core::error::JsError;
use deno_runtime::BootstrapOptions;
use deno_runtime::FeatureChecker;
use deno_runtime::WorkerExecutionMode;
use deno_runtime::WorkerLogLevel;
use deno_runtime::coverage::CoverageCollector;
use deno_runtime::coverage::take_early_collector;
use deno_runtime::deno_fs::RealFs;
use deno_runtime::deno_inspector_server::MainInspectorSessionChannel;
use deno_runtime::deno_inspector_server::create_inspector_server;
use deno_runtime::deno_os::OpExitCallbacks;
use deno_runtime::deno_permissions::Permissions;
use deno_runtime::deno_permissions::PermissionsContainer;
use deno_runtime::deno_permissions::RuntimePermissionDescriptorParser;
use deno_runtime::deno_web::Blob;
use deno_runtime::deno_web::BlobStore;
use deno_runtime::deno_web::InMemoryBroadcastChannel;
use deno_runtime::fmt_errors::format_js_error;
use deno_runtime::ops::worker_host::CreateWebWorkerCb;
use deno_runtime::tokio_util::create_and_run_current_thread_with_maybe_metrics;
use deno_runtime::web_worker::WebWorker;
use deno_runtime::web_worker::WebWorkerOptions;
use deno_runtime::web_worker::WebWorkerServiceOptions;
use deno_runtime::worker::MainWorker;
use deno_runtime::worker::WorkerOptions;
use deno_runtime::worker::WorkerServiceOptions;

use deno_runtime::UNSTABLE_FEATURES;

use crate::certs::CertStore;
use crate::flags::RunFlags;
use crate::import_permissions::ImportPermissions;
use crate::import_permissions::apply_import_defaults;
use crate::loader::Loader;
use crate::remote;
use crate::test_driver::Reporter;
use crate::version::DE_RUNTIME_VERSION;
use crate::version::DENO_VERSION;
use crate::version::USER_AGENT;

use sys_traits::EnvHomeDir;
use sys_traits::EnvVar;

type Sys = sys_traits::impls::RealSys;

/// The cache of remote modules: `DE_RUNTIME_DIR`, else
/// `$XDG_CACHE_HOME/de-runtime`, else `~/.cache/de-runtime` (`$HOME`, or the
/// home directory of the user account, as upstream). Empty values are ignored,
/// so is a relative `XDG_CACHE_HOME` (XDG spec). Made absolute here, so that
/// `Deno.chdir()` does not move it.
fn cache_dir() -> Result<PathBuf, String> {
  let sys = Sys::default();
  let dir = if let Some(dir) = sys.env_var_path("DE_RUNTIME_DIR") {
    dir
  } else if let Some(dir) = sys
    .env_var_path("XDG_CACHE_HOME")
    .filter(|dir| dir.is_absolute())
  {
    dir.join("de-runtime")
  } else if let Some(home) = sys.env_home_dir() {
    home.join(".cache").join("de-runtime")
  } else {
    return Err(
      "Could not resolve the module cache directory. Set the DE_RUNTIME_DIR environment variable (or XDG_CACHE_HOME or HOME)."
        .to_string(),
    );
  };
  std::path::absolute(&dir)
    .map_err(|e| format!("cache directory `{}`: {e}", dir.display()))
}

/// A path (made absolute and normalized against the working directory, without
/// resolving symlinks) or a URL, as upstream's `resolve_url_or_path`.
pub(crate) fn resolve_url_or_path(
  specifier: &str,
) -> Result<ModuleSpecifier, String> {
  let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
  deno_core::resolve_url_or_path(specifier, &cwd)
    .map_err(|e| format!("{specifier}: {e}"))
}

fn load_import_map(path: &str) -> Result<import_map::ImportMap, String> {
  // A path or `file:` URL (the file need not exist yet: reading it reports
  // that), or a `data:` URL.
  let url = resolve_url_or_path(path)?;
  let unable = |e: &dyn std::fmt::Display| {
    format!("Unable to load '{url}' import map\n\nCaused by:\n    {e}")
  };
  let text = match url.scheme() {
    "data" => {
      let data = deno_media_type::data_url::RawDataUrl::parse(&url)
        .map_err(|e| unable(&e))?;
      String::from_utf8_lossy(&data.bytes).into_owned()
    }
    "file" => {
      let file = url
        .to_file_path()
        .map_err(|_| unable(&"not a local file path"))?;
      std::fs::read_to_string(file).map_err(|e| unable(&e))?
    }
    "http" | "https" => {
      return Err(format!(
        "--import-map `{url}`: remote import maps are not supported (download it and pass the file)"
      ));
    }
    scheme => {
      return Err(format!(
        "--import-map `{url}`: unsupported scheme `{scheme}` (expected a file path, a file: or a data: URL)"
      ));
    }
  };
  import_map::parse_from_json(url.clone(), &text)
    .map(|result| result.import_map)
    .map_err(|e| format!("import map `{url}`: {e}"))
}

/// Whether `DENO_TRACE_PERMISSIONS=1`: permission prompts show the stack trace
/// of the call that asks (upstream's `has_trace_permissions_enabled`).
fn trace_permissions() -> bool {
  std::env::var_os("DENO_TRACE_PERMISSIONS").is_some_and(|v| v == "1")
}

/// The memory V8 sizes its heap limits from, instead of its browser-tab
/// default of about 1.4 GB (upstream's `create_isolate_create_params`): the
/// system memory or, on Linux with `DENO_USE_CGROUPS` set, the memory limit of
/// the process's cgroup.
fn heap_memory_limit() -> Option<u64> {
  let total = deno_runtime::deno_os::sys_info::mem_info().map(|m| m.total);
  #[cfg(any(target_os = "android", target_os = "linux"))]
  if std::env::var_os("DENO_USE_CGROUPS").is_some() {
    return cgroup_memory_limit().or(total);
  }
  total
}

/// The memory limit of the cgroup (v1 or v2) the process is in.
#[cfg(any(target_os = "android", target_os = "linux"))]
fn cgroup_memory_limit() -> Option<u64> {
  let self_cgroup = std::fs::read_to_string("/proc/self/cgroup").ok()?;
  let mut limit_file = None;
  for line in self_cgroup.lines() {
    match line.split(':').collect::<Vec<_>>()[..] {
      // The v1 memory controller wins (hybrid hierarchies have both).
      [_, "memory", path] => {
        limit_file = Some(
          std::path::Path::new("/sys/fs/cgroup/memory")
            .join(path.trim_start_matches('/'))
            .join("memory.limit_in_bytes"),
        );
        break;
      }
      ["0", "", path] => {
        limit_file = Some(
          std::path::Path::new("/sys/fs/cgroup")
            .join(path.trim_start_matches('/'))
            .join("memory.max"),
        );
      }
      _ => {}
    }
  }
  // `max` (no limit) does not parse.
  std::fs::read_to_string(limit_file?)
    .ok()?
    .trim()
    .parse()
    .ok()
}

fn create_params(
  heap_memory_limit: Option<u64>,
) -> Option<deno_core::v8::CreateParams> {
  heap_memory_limit.map(|memory| {
    deno_core::v8::CreateParams::default()
      .heap_limits_from_system_memory(memory, 0)
  })
}

/// Settings every worker, main or Web Worker, is created with.
#[derive(Clone)]
struct WorkerConfig {
  import_map: Arc<Option<import_map::ImportMap>>,
  cache_dir: PathBuf,
  location: Option<ModuleSpecifier>,
  enable_testing_features: bool,
  unsafely_ignore_certificate_errors: Option<Vec<String>>,
  cert_store: Arc<CertStore>,
  /// The main thread's module client. Each Web Worker builds its own: pooled
  /// connections are driven by the runtime that opened them, so a shared
  /// client stalls a worker's imports while the main thread is busy.
  http_client: reqwest::Client,
  /// The `--unstable-*` features that are on, and their bootstrap ids.
  feature_checker: Arc<FeatureChecker>,
  unstable_features: Vec<i32>,
  no_legacy_abort: bool,
  log_level: WorkerLogLevel,
  enable_raw_imports: bool,
  coverage_dir: Option<PathBuf>,
  /// `Deno.args`, in the main worker and in Web Workers.
  args: Vec<String>,
  seed: Option<u64>,
  heap_memory_limit: Option<u64>,
  trace_permissions: bool,
  /// How Web Workers reach the main worker's inspector, which exposes them
  /// to the debugger as targets. Filled once the main worker exists.
  main_inspector_session_tx: MainInspectorSessionChannel,
  // Shared by the main worker and every Web Worker, so that blob URLs,
  // `BroadcastChannel`, `SharedArrayBuffer` and `WebAssembly.Module` work
  // across them.
  blob_store: Arc<BlobStore>,
  broadcast_channel: InMemoryBroadcastChannel,
  shared_array_buffer_store: SharedArrayBufferStore,
  compiled_wasm_module_store: CompiledWasmModuleStore,
}

impl WorkerConfig {
  fn from_flags(flags: &RunFlags) -> Result<Self, String> {
    let import_map = Arc::new(
      flags
        .import_map
        .as_deref()
        .map(load_import_map)
        .transpose()?,
    );
    let location = flags
      .location
      .as_deref()
      .map(|url| {
        ModuleSpecifier::parse(url)
          .map_err(|e| format!("--location `{url}`: {e}"))
      })
      .transpose()?;
    let mut feature_checker = FeatureChecker::default();
    feature_checker.set_exit_cb(Box::new(|feature, api_name| {
      eprintln!(
        "Unstable API '{api_name}'. The `--unstable-{feature}` flag must be provided."
      );
      std::process::exit(70);
    }));
    let mut unstable_features = Vec::new();
    for feature in UNSTABLE_FEATURES {
      if flags.unstable.contains(&feature.name) {
        feature_checker.enable_feature(feature.name);
        unstable_features.push(feature.id);
      }
    }
    remote::warn_unsafe_certificates(&flags.unsafely_ignore_certificate_errors);
    let cert_store = Arc::new(CertStore::load(&flags.certs)?);
    Ok(Self {
      import_map,
      cache_dir: cache_dir()?,
      location,
      enable_testing_features: flags.enable_testing_features,
      unsafely_ignore_certificate_errors: flags
        .unsafely_ignore_certificate_errors
        .clone(),
      cert_store: cert_store.clone(),
      http_client: remote::build_client(
        cert_store.store(),
        flags.unsafely_ignore_certificate_errors.clone(),
      )?,
      feature_checker: Arc::new(feature_checker),
      unstable_features,
      // `--unstable-no-legacy-abort` is a no-op: request.signal no longer aborts on
      // successfully completed requests.
      no_legacy_abort: true,
      log_level: flags.log_level.map(Into::into).unwrap_or_default(),
      enable_raw_imports: flags.unstable.contains(&"raw-imports"),
      coverage_dir: flags
        .coverage_dir
        .as_ref()
        .map(std::path::absolute)
        .transpose()
        .map_err(|e| format!("--coverage: {e}"))?,
      args: flags.script_args.clone(),
      seed: flags.seed,
      heap_memory_limit: heap_memory_limit(),
      trace_permissions: trace_permissions(),
      main_inspector_session_tx: MainInspectorSessionChannel::new(),
      blob_store: Arc::new(BlobStore::default()),
      broadcast_channel: Default::default(),
      shared_array_buffer_store: Default::default(),
      compiled_wasm_module_store: Default::default(),
    })
  }

  /// The same settings with the stores that the workers share empty: for a
  /// program that must not see what an earlier one left in them.
  fn fresh(&self) -> Self {
    Self {
      main_inspector_session_tx: MainInspectorSessionChannel::new(),
      blob_store: Arc::new(BlobStore::default()),
      broadcast_channel: Default::default(),
      shared_array_buffer_store: Default::default(),
      compiled_wasm_module_store: Default::default(),
      ..self.clone()
    }
  }

  fn loader(
    &self,
    eval_source: Option<(ModuleSpecifier, Arc<String>)>,
    main_module_blob: Option<(ModuleSpecifier, Arc<Blob>)>,
    imports: Rc<ImportPermissions>,
    http_client: reqwest::Client,
  ) -> Loader {
    Loader {
      imports,
      import_map: self.import_map.clone(),
      cache_dir: self.cache_dir.clone(),
      eval_source,
      main_module_blob,
      blob_store: self.blob_store.clone(),
      in_flight: Default::default(),
      sources: Default::default(),
      http_client,
      raw_imports: self.enable_raw_imports,
      failed_dynamic_imports: Default::default(),
    }
  }

  /// A module client for a Web Worker's thread (see `http_client`). Should
  /// building it fail, the main thread's client still works.
  fn worker_http_client(&self) -> reqwest::Client {
    remote::build_client(
      self.cert_store.store(),
      self.unsafely_ignore_certificate_errors.clone(),
    )
    .unwrap_or_else(|_| self.http_client.clone())
  }
}

fn create_web_worker_callback(config: WorkerConfig) -> Arc<CreateWebWorkerCb> {
  Arc::new(move |args| {
    let services = WebWorkerServiceOptions {
      blob_store: config.blob_store.clone(),
      broadcast_channel: config.broadcast_channel.clone(),
      compiled_wasm_module_store: Some(
        config.compiled_wasm_module_store.clone(),
      ),
      feature_checker: config.feature_checker.clone(),
      fs: Arc::new(RealFs),
      main_inspector_session_tx: config.main_inspector_session_tx.clone(),
      module_loader: Rc::new(
        config.loader(
          None,
          // The root blob, captured when the worker was created: the
          // program may revoke its URL right after `new Worker(url)`.
          args
            .maybe_main_module_blob
            .clone()
            .map(|blob| (args.main_module.clone(), blob)),
          ImportPermissions::new(
            args.permissions.clone(),
            Some(args.parent_permissions),
          ),
          config.worker_http_client(),
        ),
      ),
      permissions: args.permissions,
      root_cert_store_provider: Some(config.cert_store.clone()),
      shared_array_buffer_store: Some(config.shared_array_buffer_store.clone()),
    };
    let options = WebWorkerOptions {
      name: args.name,
      main_module: args.main_module.clone(),
      worker_id: args.worker_id,
      bootstrap: BootstrapOptions {
        args: config.args.clone(),
        location: Some(args.main_module),
        mode: WorkerExecutionMode::Worker,
        deno_version: DENO_VERSION.to_string(),
        de_runtime_version: DE_RUNTIME_VERSION.to_string(),
        user_agent: USER_AGENT.to_string(),
        enable_testing_features: config.enable_testing_features,
        unstable_features: config.unstable_features.clone(),
        no_legacy_abort: config.no_legacy_abort,
        locale: deno_core::v8::icu::get_language_tag(),
        log_level: config.log_level,
        ..Default::default()
      },
      extensions: vec![],
      startup_snapshot: deno_snapshots::CLI_SNAPSHOT,
      unsafely_ignore_certificate_errors: config
        .unsafely_ignore_certificate_errors
        .clone(),
      create_params: create_params(config.heap_memory_limit),
      seed: config.seed,
      create_web_worker_cb: create_web_worker_callback(config.clone()),
      format_js_error_fn: Some(Arc::new(|e| format_js_error(e, None))),
      worker_type: args.worker_type,
      stdio: Default::default(),
      trace_ops: None,
      close_on_idle: args.close_on_idle,
      maybe_main_module_blob: args.maybe_main_module_blob,
      maybe_coverage_dir: config.coverage_dir.clone(),
      enable_raw_imports: config.enable_raw_imports,
      enable_stack_trace_arg_in_ops: config.trace_permissions,
      wait_for_debugger_on_start: args.wait_for_debugger_on_start,
      wait_for_page_wait_for_debugger: args.wait_for_page_wait_for_debugger,
    };
    WebWorker::bootstrap_from_options(services, options)
  })
}

/// What a worker is for: running a program, or the tests of a file.
enum Job {
  Run,
  Test {
    filter: Option<String>,
    reporter: Rc<RefCell<Reporter>>,
  },
}

/// Runs the script (or the tests) and returns the process exit code.
pub fn run(flags: RunFlags) -> Result<i32, String> {
  // The programs to run: one for `run` and `eval`, a file each for `test`.
  let modules = if let Some(test) = &flags.test {
    crate::test_driver::collect_modules(&test.files)?
  } else if flags.eval.is_some() {
    // A virtual module next to the working directory, as `deno eval` does.
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    vec![
      ModuleSpecifier::from_file_path(cwd.join(&flags.entry))
        .map_err(|_| "bad working directory".to_string())?,
    ]
  } else {
    // A missing file is reported by the loader as `Module not found "<url>"`.
    vec![resolve_url_or_path(&flags.entry)?]
  };
  let eval_source = flags.eval.clone();
  // `test`: the filter.
  let test = flags.test.as_ref().map(|test| test.filter.clone());
  let config = WorkerConfig::from_flags(&flags)?;
  if let Some(addr) = flags.inspector_address() {
    // The workers created from here on register with it.
    create_inspector_server(addr, USER_AGENT, flags.inspect_publish_uid)
      .map_err(|e| match std::error::Error::source(&e) {
        Some(cause) => format!("{e}\n\nCaused by:\n    {cause}"),
        None => e.to_string(),
      })?;
  }
  let inspect_brk = flags.inspect_brk.is_some();
  let inspect_wait = flags.inspect_wait.is_some();

  // Each program has permissions of its own: a file's `Deno.permissions`
  // changes do not reach the next one.
  let parser = Arc::new(RuntimePermissionDescriptorParser::new(Sys::default()));
  let permissions = modules
    .iter()
    .map(|module| {
      let mut options = flags.permissions.clone();
      apply_import_defaults(&mut options, module);
      if flags.allow_all {
        Ok(PermissionsContainer::allow_all(parser.clone()))
      } else {
        let permissions = Permissions::from_options(parser.as_ref(), &options)
          .map_err(|e| e.to_string())?;
        Ok(PermissionsContainer::new(parser.clone(), permissions))
      }
    })
    .collect::<Result<Vec<_>, String>>()?;

  // Upstream's runtime: at most 32 blocking threads, a bigger stack for them
  // in debug builds, the `DENO_TOKIO_*` settings. It is shut down without
  // waiting for blocking tasks, such as a read on a FIFO that nothing will
  // ever write to, which would hang the exit.
  let code = create_and_run_current_thread_with_maybe_metrics(async move {
    let reporter = Rc::new(RefCell::new(Reporter::new()));
    let mut code = 0;
    for (module, permissions) in modules.into_iter().zip(permissions) {
      let eval_source = eval_source
        .clone()
        .map(|code| (module.clone(), Arc::new(code)));
      let (config, job) = match &test {
        // A file must not see what the previous one left in the stores the
        // workers share (blob URLs, broadcast channels, ...).
        Some(filter) => (
          config.fresh(),
          Job::Test {
            filter: filter.clone(),
            reporter: reporter.clone(),
          },
        ),
        None => (config.clone(), Job::Run),
      };
      code = run_worker(
        &config,
        &module,
        eval_source,
        permissions,
        (inspect_brk, inspect_wait),
        job,
      )
      .await;
    }
    if test.is_some() {
      code = reporter.borrow().summary();
    }
    code
  });
  Ok(code)
}

/// Runs `main_module` in a new worker, until the program is done, and returns
/// its exit code (always 0 for a `Job::Test`: the reporter has the results).
async fn run_worker(
  config: &WorkerConfig,
  main_module: &ModuleSpecifier,
  eval_source: Option<(ModuleSpecifier, Arc<String>)>,
  permissions: PermissionsContainer,
  (inspect_brk, inspect_wait): (bool, bool),
  job: Job,
) -> i32 {
  let services = WorkerServiceOptions {
    blob_store: config.blob_store.clone(),
    broadcast_channel: config.broadcast_channel.clone(),
    feature_checker: config.feature_checker.clone(),
    fs: Arc::new(RealFs),
    module_loader: Rc::new(config.loader(
      eval_source,
      None,
      ImportPermissions::new(permissions.clone(), None),
      config.http_client.clone(),
    )),
    permissions,
    root_cert_store_provider: Some(config.cert_store.clone()),
    fetch_dns_resolver: Default::default(),
    shared_array_buffer_store: Some(config.shared_array_buffer_store.clone()),
    compiled_wasm_module_store: Some(config.compiled_wasm_module_store.clone()),
    v8_code_cache: None,
  };
  let options = WorkerOptions {
    bootstrap: BootstrapOptions {
      args: config.args.clone(),
      deno_version: DENO_VERSION.to_string(),
      de_runtime_version: DE_RUNTIME_VERSION.to_string(),
      user_agent: USER_AGENT.to_string(),
      location: config.location.clone(),
      enable_testing_features: config.enable_testing_features,
      unstable_features: config.unstable_features.clone(),
      no_legacy_abort: config.no_legacy_abort,
      locale: deno_core::v8::icu::get_language_tag(),
      log_level: config.log_level,
      ..Default::default()
    },
    seed: config.seed,
    unsafely_ignore_certificate_errors: config
      .unsafely_ignore_certificate_errors
      .clone(),
    startup_snapshot: deno_snapshots::CLI_SNAPSHOT,
    create_params: create_params(config.heap_memory_limit),
    create_web_worker_cb: create_web_worker_callback(config.clone()),
    enable_raw_imports: config.enable_raw_imports,
    enable_stack_trace_arg_in_ops: config.trace_permissions,
    maybe_coverage_dir: config.coverage_dir.clone(),
    // Handed down to the Web Workers, which print their uncaught errors.
    format_js_error_fn: Some(Arc::new(|e| format_js_error(e, None))),
    should_break_on_first_statement: inspect_brk,
    should_wait_for_inspector_session: inspect_wait,
    ..Default::default()
  };
  let mut worker =
    MainWorker::bootstrap_from_options(main_module, services, options);
  let inspector = worker.js_runtime.inspector();
  config
    .main_inspector_session_tx
    .set(inspector.get_session_sender());
  // Shared with the `Deno.exit()` hook, which skips the code below.
  let collector = config.coverage_dir.clone().map(|dir| {
    // A runtime without a startup snapshot (the `no-snapshot` feature) is
    // already collecting, from before its own JS ran.
    let c = take_early_collector(&mut worker.js_runtime).unwrap_or_else(|| {
      let mut c = CoverageCollector::new(&mut worker.js_runtime, dir, false);
      c.start_collecting();
      c
    });
    Rc::new(RefCell::new(c))
  });
  let mut callbacks = OpExitCallbacks::default();
  if let Some(c) = &collector {
    let c = c.clone();
    callbacks.push(Box::new(move || {
      let _ = c.borrow_mut().stop_collecting();
    }));
  }
  // As upstream: on `Deno.exit()`, which skips the shutdown that tells the
  // debugger the context is gone, a debugger that asked to be told
  // (`NodeRuntime.notifyWhenWaitingForDisconnect`) is, and the exit waits
  // for it to disconnect.
  callbacks.push(Box::new(move || {
    if inspector
      .sessions_state()
      .has_nonblocking_wait_for_disconnect
    {
      inspector.broadcast_context_destroyed();
      inspector.broadcast_waiting_for_disconnect();
      log::info!("Waiting for the debugger to disconnect...");
      inspector.wait_for_sessions_disconnect();
    }
  }));
  worker.js_runtime.op_state().borrow_mut().put(callbacks);
  // As upstream, the end of the program waits for a debugger that is still
  // attached, unless coverage is collected: its own session would keep it
  // waiting.
  let wait_for_inspector = collector.is_none();
  let code = match job {
    Job::Run => match drive(&mut worker, main_module, wait_for_inspector).await
    {
      Ok(code) => code,
      Err(e) => {
        eprintln!("error: {}", format_error(&*e));
        1
      }
    },
    Job::Test { filter, reporter } => {
      crate::test_driver::drive(
        &mut worker,
        main_module,
        filter.as_deref(),
        &reporter,
      )
      .await;
      0
    }
  };
  if let Some(c) = &collector
    && let Err(e) = c.borrow_mut().stop_collecting()
  {
    eprintln!("error: writing coverage: {e}");
  }
  code
}

/// Loads and evaluates the main module, drives the event loop until the
/// program is done and fires the `load`, `beforeunload` and `unload` events.
/// With `wait_for_inspector`, the program is not done while a debugger is
/// attached.
async fn drive(
  worker: &mut MainWorker,
  main_module: &ModuleSpecifier,
  wait_for_inspector: bool,
) -> Result<i32, Box<dyn std::error::Error>> {
  worker.execute_main_module(main_module).await?;
  worker.dispatch_load_event()?;
  loop {
    worker.run_event_loop(wait_for_inspector).await?;
    // A `beforeunload` handler may schedule more work by cancelling the event.
    if !worker.dispatch_beforeunload_event()? {
      break;
    }
  }
  worker.dispatch_unload_event()?;
  Ok(worker.exit_code())
}

/// The report of an error that ended the program: the formatted JavaScript
/// error (source line, cause chain, hints) when it is one, else its message.
pub(crate) fn format_error(e: &(dyn std::error::Error + 'static)) -> String {
  let cwd = std::env::current_dir()
    .ok()
    .and_then(|dir| ModuleSpecifier::from_directory_path(dir).ok());
  if let Some(js) = js_error(e) {
    return format_js_error(js, cwd.as_ref());
  }
  e.to_string()
}

fn js_error<'a>(
  e: &'a (dyn std::error::Error + 'static),
) -> Option<&'a JsError> {
  if let Some(core) = e.downcast_ref::<CoreError>() {
    match core.as_kind() {
      CoreErrorKind::Js(js) => return Some(js),
      CoreErrorKind::JsBox(b) => {
        if let Some(js) = b.get_inner_ref().and_then(|e| e.downcast_ref()) {
          return Some(js);
        }
      }
      _ => {}
    }
  }
  if let Some(js) = e.downcast_ref::<Box<JsError>>() {
    return Some(js);
  }
  e.downcast_ref::<JsError>()
}
