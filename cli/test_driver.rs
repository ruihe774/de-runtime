// Copyright 2018-2026 the Deno authors. MIT license.

//! `de-runtime test`: runs the `Deno.test` cases of a file.
//!
//! The runner is JavaScript (`runtime/js/40_test.ts`, in the snapshot). The driver
//! asks it to install `Deno.test` before the test file is loaded and to run the
//! collected tests after. The runner reports every result through
//! `op_test_report`; the [`Reporter`] here prints them and decides the exit code.

use std::cell::RefCell;
use std::io::Write;
use std::rc::Rc;
use std::time::Instant;

use deno_core::ModuleSpecifier;
use deno_core::PollEventLoopOptions;
use deno_core::serde_json;
use deno_runtime::ops::runtime::TestReport;
use deno_runtime::worker::MainWorker;
use serde::Deserialize;

use crate::worker::format_error;

/// An event of the runner (see `test_runner.ts`).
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

struct Reporter {
  file: String,
  started: Instant,
  only: bool,
  passed: usize,
  failed: usize,
  ignored: usize,
  /// The test whose name is printed, waiting for its result.
  running: Option<String>,
  /// Failed tests with their errors.
  failures: Vec<(String, String)>,
  /// Errors that belong to no test (a failing hook, an uncaught error between
  /// tests) and failures to load the file.
  outside: Vec<(String, String)>,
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
  fn new(file: &ModuleSpecifier) -> Self {
    Self {
      file: file.to_string(),
      started: Instant::now(),
      only: false,
      passed: 0,
      failed: 0,
      ignored: 0,
      running: None,
      failures: Vec::new(),
      outside: Vec::new(),
    }
  }

  fn event(&mut self, event: Event) {
    match event {
      Event::Plan { count, only } => {
        self.only = only;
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
            self.failures.push((name, error.unwrap_or_default()));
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
        self.outside.push((location, error));
      }
      Event::Warning { message } => {
        self.finish_line();
        out(&format!("warning: {message}\n"));
      }
      Event::Exit { code } => {
        self.finish_line();
        out(&format!(
          "\nerror: Deno.exit({code}) was called by a test with sanitizeExit: false; the process exits and the remaining tests do not run\n"
        ));
      }
    }
  }

  /// A test is running and its name is printed: end the line.
  fn finish_line(&mut self) {
    if self.running.is_some() {
      out("\n");
    }
  }

  fn file_failed(&mut self, error: String) {
    self
      .outside
      .push(("loading the test file".to_string(), error));
  }

  /// Prints the failures and the summary; the exit code.
  fn summary(&self) -> i32 {
    let mut text = String::new();
    if !self.failures.is_empty() || !self.outside.is_empty() {
      text.push_str("\n ERRORS \n");
      for (name, error) in &self.failures {
        text.push_str(&format!("\n{name} => {}\n{error}\n", self.file));
      }
      for (location, error) in &self.outside {
        text.push_str(&format!("\n{location} => {}\n{error}\n", self.file));
      }
    }
    if !self.failures.is_empty() {
      text.push_str("\n FAILURES \n\n");
      for (name, _) in &self.failures {
        text.push_str(&format!("{name} => {}\n", self.file));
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

/// Runs the tests of `main_module` in `worker` and returns the exit code.
pub async fn drive(
  worker: &mut MainWorker,
  main_module: &ModuleSpecifier,
  filter: Option<&str>,
) -> Result<i32, Box<dyn std::error::Error>> {
  let reporter = Rc::new(RefCell::new(Reporter::new(main_module)));
  let sink = reporter.clone();
  worker
    .js_runtime
    .op_state()
    .borrow_mut()
    .put(TestReport(Rc::new(
      move |event| match serde_json::from_value(event) {
        Ok(event) => sink.borrow_mut().event(event),
        Err(e) => eprintln!("error: malformed test event: {e}"),
      },
    )));
  // `Deno.test` must collect the tests before the file registers them.
  worker.js_runtime.execute_script(
    "de:test-install",
    "Deno[Deno.internal].testRunner.install()",
  )?;
  if let Err(e) = worker.execute_main_module(main_module).await {
    // A file that does not load has no tests to run.
    let error = format_error(&e);
    eprintln!("error: {error}");
    reporter.borrow_mut().file_failed(error);
    return Ok(reporter.borrow().summary());
  }
  let call = format!(
    "Deno[Deno.internal].testRunner.run({})",
    serde_json::to_string(&filter)?,
  );
  let promise = worker.js_runtime.execute_script("de:test-run", call)?;
  let settled = worker.js_runtime.resolve(promise);
  worker
    .js_runtime
    .with_event_loop_promise(Box::pin(settled), PollEventLoopOptions::default())
    .await?;
  let code = reporter.borrow().summary();
  Ok(code)
}
