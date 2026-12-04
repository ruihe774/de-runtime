// Copyright 2018-2026 the Deno authors. MIT license.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::AtomicUsize;
use std::sync::atomic::Ordering;

use deno_error::JsErrorBox;
use serde_v8::JsBuffer;

use crate::CrossIsolateStore;
use crate::JsRuntime;
use crate::OpState;
use crate::RuntimeOptions;
use crate::op2;

mod error;
mod jsrealm;
mod misc;
mod ops;
mod snapshot;

#[derive(Copy, Clone)]
pub enum Mode {
  Async,
  AsyncDeferred,
  AsyncZeroCopy(bool),
}

struct TestState {
  mode: Mode,
  dispatch_count: Arc<AtomicUsize>,
}

#[allow(clippy::await_holding_refcell_ref, reason = "false positive")]
#[op2]
async fn op_test(
  rc_op_state: Rc<RefCell<OpState>>,
  control: u8,
  #[buffer] buf: Option<JsBuffer>,
) -> Result<u8, JsErrorBox> {
  let op_state_ = rc_op_state.borrow();
  let test_state = op_state_.borrow::<TestState>();
  test_state.dispatch_count.fetch_add(1, Ordering::Relaxed);
  let mode = test_state.mode;
  drop(op_state_);
  match mode {
    Mode::Async => {
      assert_eq!(control, 42);
      Ok(43)
    }
    Mode::AsyncDeferred => {
      tokio::task::yield_now().await;
      assert_eq!(control, 42);
      Ok(43)
    }
    Mode::AsyncZeroCopy(has_buffer) => {
      assert_eq!(buf.is_some(), has_buffer);
      if let Some(buf) = buf {
        assert_eq!(buf.len(), 1);
      }
      Ok(43)
    }
  }
}

fn setup(mode: Mode) -> (JsRuntime, Arc<AtomicUsize>) {
  let dispatch_count = Arc::new(AtomicUsize::new(0));
  deno_core::extension!(
    test_ext,
    ops = [op_test],
    options = {
      mode: Mode,
      dispatch_count: Arc<AtomicUsize>,
    },
    state = |state, options| {
      state.put(TestState {
        mode: options.mode,
        dispatch_count: options.dispatch_count
      })
    }
  );
  let mut runtime = JsRuntime::new(RuntimeOptions {
    extensions: vec![test_ext::init(mode, dispatch_count.clone())],
    shared_array_buffer_store: Some(CrossIsolateStore::default()),
    ..Default::default()
  });

  runtime
    .execute_script(
      "setup.js",
      r#"
      function assert(cond) {
        if (!cond) {
          throw Error("assert");
        }
      }
      "#,
    )
    .unwrap();
  assert_eq!(dispatch_count.load(Ordering::Relaxed), 0);
  (runtime, dispatch_count)
}

/// Runs the calling test in a child process of its own when it creates a
/// snapshot, and returns whether the caller should run the test body (true
/// only in the child).
///
/// A V8 snapshot-creating isolate cannot share a process with other live
/// isolates: constructing one while another thread builds or runs an isolate
/// segfaults inside V8 (deserializer fatals, string-table lookups during lazy
/// compilation), whichever tests those threads belong to. A lock among the
/// snapshot tests is not enough, because the other tests of the crate create
/// isolates too, so each snapshot-creating test gets a process to itself.
/// Production never does this: a snapshot is created by a build script in a
/// process that has no other isolate.
pub(crate) fn run_in_isolated_process(test_name: &str) -> bool {
  const CHILD_VAR: &str = "DENO_CORE_ISOLATED_TEST_CHILD";
  #[allow(
    clippy::disallowed_methods,
    reason = "test-only process handshake, outside the runtime"
  )]
  let is_child = std::env::var_os(CHILD_VAR).is_some();
  if is_child {
    return true;
  }
  let output = std::process::Command::new(std::env::current_exe().unwrap())
    .args(["--exact", test_name, "--test-threads=1", "--nocapture"])
    .env(CHILD_VAR, "1")
    .output()
    .unwrap();
  assert!(
    output.status.success(),
    "isolated test {test_name} failed ({}):\n{}\n{}",
    output.status,
    String::from_utf8_lossy(&output.stdout),
    String::from_utf8_lossy(&output.stderr),
  );
  assert!(
    String::from_utf8_lossy(&output.stdout).contains("1 passed"),
    "isolated test {test_name} did not run"
  );
  false
}

/// Put `isolated_snapshot_test!();` first in every test that creates a
/// snapshot (see [`run_in_isolated_process`]).
macro_rules! isolated_snapshot_test {
  () => {
    fn __marker() {}
    let name = std::any::type_name_of_val(&__marker);
    let name = name.strip_suffix("::__marker").unwrap();
    let name = name.split_once("::").unwrap().1;
    if !$crate::runtime::tests::run_in_isolated_process(name) {
      return;
    }
  };
}
pub(crate) use isolated_snapshot_test;
