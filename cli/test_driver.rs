// Copyright 2018-2026 the Deno authors. MIT license.

//! `de-runtime test`: runs the `Deno.test` cases of files, one fresh worker each.
//!
//! The runner is JavaScript (`runtime/js/40_test.ts`, in the snapshot). The driver
//! asks it to install `Deno.test` before the test file is loaded and to run the
//! collected tests after. The runner reports every result through
//! `op_test_report`; the [`Reporter`] here prints them and decides the exit code.

use std::cell::RefCell;
use std::collections::HashSet;
use std::io::Write;
use std::path::Path;
use std::rc::Rc;
use std::time::Instant;

use deno_core::ModuleSpecifier;
use deno_core::PollEventLoopOptions;
use deno_core::serde_json;
use deno_core::v8;
use deno_runtime::deno_os::WatcherExitHandle;
use deno_runtime::deno_os::WatcherExited;
use deno_runtime::ops::runtime::TestReport;
use deno_runtime::worker::MainWorker;
use serde::Deserialize;

use crate::worker::format_error;

/// An event of the runner (see `runtime/js/40_test.ts`).
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum Event {
  Plan {
    count: usize,
    only: bool,
  },
  Start {
    name: String,
  },
  Test {
    name: String,
    status: Status,
    ms: u64,
    error: Option<String>,
  },
  Error {
    #[serde(rename = "where")]
    location: String,
    error: String,
  },
  Warning {
    message: String,
  },
  Exit {
    code: i32,
  },
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Status {
  Ok,
  Failed,
  Ignored,
}

/// A failure, with the file it happened in.
struct Failure {
  file: String,
  /// The test, or what failed outside a test (a hook, loading the file).
  name: String,
  error: String,
}

/// Prints the results of all the files and decides the exit code.
pub struct Reporter {
  file: String,
  started: Instant,
  only: bool,
  passed: usize,
  failed: usize,
  ignored: usize,
  /// The test whose name is printed, waiting for its result.
  running: Option<String>,
  /// `Deno.exit()` ended the current file.
  exited: bool,
  /// Failed tests.
  failures: Vec<Failure>,
  /// Errors that belong to no test (a failing hook, an uncaught error between
  /// tests), failures to load a file and files ended by `Deno.exit()`.
  outside: Vec<Failure>,
}

fn out(text: &str) {
  let mut stdout = std::io::stdout().lock();
  let _ = stdout.write_all(text.as_bytes());
  let _ = stdout.flush();
}

fn plural(n: usize) -> &'static str {
  if n == 1 { "" } else { "s" }
}

impl Reporter {
  pub fn new() -> Self {
    Self {
      file: String::new(),
      started: Instant::now(),
      only: false,
      passed: 0,
      failed: 0,
      ignored: 0,
      running: None,
      exited: false,
      failures: Vec::new(),
      outside: Vec::new(),
    }
  }

  /// The results that follow are those of `file`.
  fn begin_file(&mut self, file: &ModuleSpecifier) {
    self.file = file.to_string();
    self.running = None;
    self.exited = false;
  }

  fn event(&mut self, event: Event) {
    match event {
      Event::Plan { count, only } => {
        self.only |= only;
        out(&format!(
          "running {count} test{} from {}\n",
          plural(count),
          self.file
        ));
      }
      Event::Start { name } => {
        out(&format!("{name} ..."));
        self.running = Some(name);
      }
      Event::Test {
        name,
        status,
        ms,
        error,
      } => {
        if self.running.take().as_deref() != Some(name.as_str()) {
          out(&format!("{name} ..."));
        }
        match status {
          Status::Ok => {
            self.passed += 1;
            out(&format!(" ok ({ms}ms)\n"));
          }
          Status::Failed => {
            self.failed += 1;
            out(&format!(" FAILED ({ms}ms)\n"));
            let file = self.file.clone();
            let error = error.unwrap_or_default();
            self.failures.push(Failure { file, name, error });
          }
          Status::Ignored => {
            self.ignored += 1;
            out(" ignored\n");
          }
        }
      }
      Event::Error { location, error } => {
        self.finish_line();
        out(&format!("error: {location}\n"));
        self.fail_outside(location, error);
      }
      Event::Warning { message } => {
        self.finish_line();
        out(&format!("warning: {message}\n"));
      }
      Event::Exit { code } => self.exited(code),
    }
  }

  /// A test is running and its name is printed: end the line.
  fn finish_line(&mut self) {
    if self.running.take().is_some() {
      out("\n");
    }
  }

  fn fail_outside(&mut self, name: String, error: String) {
    let file = self.file.clone();
    self.outside.push(Failure { file, name, error });
  }

  fn file_failed(&mut self, stage: &str, error: String) {
    self.fail_outside(stage.to_string(), error);
  }

  /// `Deno.exit(code)` ended the current file, so its remaining tests did not
  /// run. Reported once, whether the runner or the driver notices first.
  fn exited(&mut self, code: i32) {
    if self.exited {
      return;
    }
    self.exited = true;
    self.finish_line();
    let message = format!(
      "Deno.exit({code}) was called: the process would have exited, so the rest of the file did not run"
    );
    out(&format!("error: {message}\n"));
    self.fail_outside("Deno.exit()".to_string(), message);
  }

  /// Prints the failures and the summary; the exit code.
  pub fn summary(&self) -> i32 {
    let mut text = String::new();
    if !self.failures.is_empty() || !self.outside.is_empty() {
      text.push_str("\n ERRORS \n");
      for f in self.failures.iter().chain(&self.outside) {
        text.push_str(&format!("\n{} => {}\n{}\n", f.name, f.file, f.error));
      }
    }
    if !self.failures.is_empty() {
      text.push_str("\n FAILURES \n\n");
      for f in &self.failures {
        text.push_str(&format!("{} => {}\n", f.name, f.file));
      }
    }
    let failed = !self.failures.is_empty() || !self.outside.is_empty();
    if self.only {
      text.push_str(
        "\nerror: Test failed because the \"only\" option was used\n",
      );
    }
    let status = if failed || self.only { "FAILED" } else { "ok" };
    text.push_str(&format!(
      "\n{status} | {} passed | {} failed | {} ignored ({}ms)\n",
      self.passed,
      self.failed + self.outside.len(),
      self.ignored,
      self.started.elapsed().as_millis()
    ));
    out(&text);
    i32::from(failed || self.only)
  }
}

/// Whether a file name is a test module's: `test.ts`, `foo_test.ts` or
/// `foo.test.ts` (also `.tsx`, `.mts`, `.js`, `.jsx`, `.mjs`).
fn is_test_file(name: &str) -> bool {
  let Some((stem, ext)) = name.rsplit_once('.') else {
    return false;
  };
  matches!(ext, "ts" | "tsx" | "mts" | "js" | "jsx" | "mjs")
    && (stem == "test" || stem.ends_with("_test") || stem.ends_with(".test"))
}

/// The test modules in `dir`, recursively, sorted. Hidden directories and
/// `node_modules` are skipped.
fn collect_dir(
  dir: &Path,
  out: &mut Vec<std::path::PathBuf>,
) -> Result<(), String> {
  let mut entries = std::fs::read_dir(dir)
    .map_err(|e| format!("reading {}: {e}", dir.display()))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("reading {}: {e}", dir.display()))?;
  entries.sort_by_key(|e| e.file_name());
  for entry in entries {
    let path = entry.path();
    let name = entry.file_name().to_string_lossy().into_owned();
    // Follows symlinks, as the file system API of the runtime does.
    let Ok(meta) = std::fs::metadata(&path) else {
      continue;
    };
    if meta.is_dir() {
      if !name.starts_with('.') && name != "node_modules" {
        collect_dir(&path, out)?;
      }
    } else if is_test_file(&name) {
      out.push(path);
    }
  }
  Ok(())
}

/// The modules to test: a file or URL is taken as it is (a missing file is
/// reported when it is loaded), a directory is searched for test modules.
pub fn collect_modules(
  args: &[String],
) -> Result<Vec<ModuleSpecifier>, String> {
  let mut modules = Vec::new();
  let mut seen = HashSet::new();
  for arg in args {
    let url = crate::worker::resolve_url_or_path(arg)?;
    let dir = url.to_file_path().ok().filter(|path| path.is_dir());
    let found = match dir {
      Some(dir) => {
        let mut files = Vec::new();
        collect_dir(&dir, &mut files)?;
        if files.is_empty() {
          return Err(format!("No test modules found in {arg}"));
        }
        files
          .iter()
          .map(|f| {
            ModuleSpecifier::from_file_path(f)
              .map_err(|_| format!("bad path {}", f.display()))
          })
          .collect::<Result<Vec<_>, _>>()?
      }
      None => vec![url],
    };
    for module in found {
      if seen.insert(module.clone()) {
        modules.push(module);
      }
    }
  }
  Ok(modules)
}

/// Runs the tests of `main_module` in `worker`. What happens is reported to
/// `reporter`: a file that fails to load, an error that ends it, or a
/// `Deno.exit()` count as a failure of that file, and the caller goes on with
/// the next one.
pub async fn drive(
  worker: &mut MainWorker,
  main_module: &ModuleSpecifier,
  filter: Option<&str>,
  reporter: &Rc<RefCell<Reporter>>,
) {
  reporter.borrow_mut().begin_file(main_module);
  let sink = reporter.clone();
  {
    let state = worker.js_runtime.op_state();
    let mut state = state.borrow_mut();
    state.put(TestReport(Rc::new(
      move |event| match serde_json::from_value(event) {
        Ok(event) => sink.borrow_mut().event(event),
        Err(e) => eprintln!("error: malformed test event: {e}"),
      },
    )));
  }
  // `Deno.exit()` ends this file, not the whole run: it terminates the
  // isolate (as under `--watch` upstream) and the code below notices.
  let handle = worker.js_runtime.v8_isolate().thread_safe_handle();
  worker
    .js_runtime
    .op_state()
    .borrow_mut()
    .put(WatcherExitHandle(handle));

  let mut stage = "loading the test file";
  let result = run_file(worker, main_module, filter, &mut stage).await;
  // Whether the termination ended the run or not, the file was cut short.
  let exited = worker.js_runtime.op_state().borrow().has::<WatcherExited>();
  if exited {
    let code = worker.exit_code();
    // The isolate is torn down below: let it run what that needs.
    worker.js_runtime.v8_isolate().cancel_terminate_execution();
    reporter.borrow_mut().exited(code);
  } else if let Err(e) = result {
    let error = format_error(&*e);
    eprintln!("error: {error}");
    reporter.borrow_mut().file_failed(stage, error);
  }
}

async fn run_file(
  worker: &mut MainWorker,
  main_module: &ModuleSpecifier,
  filter: Option<&str>,
  stage: &mut &str,
) -> Result<(), Box<dyn std::error::Error>> {
  // `Deno.test` must collect the tests before the file registers them. The
  // runner hands back the function that runs them: it is kept here, so the file
  // cannot replace it, and removes itself from `Deno[Deno.internal]` so that
  // the file cannot reach it (see runtime/js/40_test.ts).
  let install = format!(
    "Deno[Deno.internal].testRunner({})",
    serde_json::to_string(&filter)?,
  );
  let run = worker
    .js_runtime
    .execute_script("[de:test-install]", install)?;
  let run: v8::Global<v8::Function> = {
    deno_core::scope!(scope, &mut worker.js_runtime);
    let run = v8::Local::new(scope, run);
    let run = v8::Local::<v8::Function>::try_from(run)
      .map_err(|_| "the test runner did not return a function")?;
    v8::Global::new(scope, run)
  };
  worker.execute_main_module(main_module).await?;
  *stage = "running the tests";
  let settled = worker.js_runtime.call(&run);
  worker
    .js_runtime
    .with_event_loop_promise(Box::pin(settled), PollEventLoopOptions::default())
    .await?;
  Ok(())
}
