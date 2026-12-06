// Copyright 2018-2026 the Deno authors. MIT license.

use std::io::BufRead;
use std::io::BufReader;
use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::sync::atomic::AtomicU32;

use parking_lot::Mutex;

use super::BrokerResponse;
use crate::ipc_pipe::IpcPipe;

// TODO(bartlomieju): currently randomly selected exit code, it should
// be documented
static BROKER_EXIT_CODE: i32 = 87;

static PERMISSION_BROKER: OnceLock<PermissionBroker> = OnceLock::new();
static PID: OnceLock<u32> = OnceLock::new();

pub fn set_broker(broker: PermissionBroker) {
  assert!(PERMISSION_BROKER.set(broker).is_ok());
  assert!(PID.set(std::process::id()).is_ok());
}

pub fn has_broker() -> bool {
  PERMISSION_BROKER.get().is_some()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PermissionBrokerRequest<'a> {
  v: u32,
  pid: u32,
  id: u32,
  datetime: String,
  permission: &'a str,
  value: Option<String>,
  /// Present only on the `run` request of a signal sent by `Deno.kill()`
  /// (and `Deno.Process.kill()`). Brokers written for upstream Deno ignore
  /// unknown keys, so they see the usual `run` request with a null value.
  #[serde(skip_serializing_if = "Option::is_none")]
  kill: Option<&'a BrokerKill<'a>>,
  /// Present only on the `run` request that names the program of a
  /// subprocess about to be spawned. Ignored by brokers written for upstream.
  #[serde(skip_serializing_if = "Option::is_none")]
  spawn: Option<&'a BrokerSpawn<'a>>,
}

/// What a spawn request tells the broker about the subprocess.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerSpawn<'a> {
  /// The arguments, without the program (argv[0]).
  pub args: &'a [String],
  /// The environment the subprocess will get, resolved: the process's
  /// environment (or nothing with `clearEnv`) with the script's variables
  /// applied. Non-UTF-8 text is converted lossily.
  pub env: std::collections::BTreeMap<String, String>,
  /// The working directory the subprocess will start in, absolute.
  pub cwd: String,
}

/// What a signal request tells the broker about its target.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokerKill<'a> {
  /// The pid the signal is sent to (negative: a process group).
  pub target_pid: i32,
  /// Canonical signal name (`SIGTERM`), or the decimal number when this
  /// platform has no name for it (`"0"`).
  pub signal: &'a str,
  /// Whether the target is a live child of the requesting worker.
  pub child: bool,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermissionBrokerResponse {
  id: u32,
  result: String,
  reason: Option<String>,
}

pub struct PermissionBroker {
  stream: Mutex<IpcPipe>,
  next_id: AtomicU32,
}

impl PermissionBroker {
  pub fn new(socket_path: impl Into<PathBuf>) -> Self {
    let socket_path = socket_path.into();
    let stream = match IpcPipe::connect(&socket_path) {
      Ok(s) => s,
      Err(err) => {
        log::error!("Failed to create permission broker: {:?}", err);
        std::process::exit(BROKER_EXIT_CODE);
      }
    };
    Self {
      stream: Mutex::new(stream),
      next_id: std::sync::atomic::AtomicU32::new(1),
    }
  }

  fn check(
    &self,
    permission: &str,
    stringified_value: Option<String>,
    kill: Option<&BrokerKill<'_>>,
    spawn: Option<&BrokerSpawn<'_>>,
  ) -> std::io::Result<BrokerResponse> {
    let mut stream = self.stream.lock();
    let id = self
      .next_id
      .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let request = PermissionBrokerRequest {
      v: 1,
      pid: *PID.get().unwrap(),
      id,
      #[allow(clippy::disallowed_methods, reason = "TODO: use sys_traits")]
      datetime: chrono::Utc::now().to_rfc3339(),
      permission,
      value: stringified_value,
      kill,
      spawn,
    };

    let msg = format!("{}\n", serde_json::to_string(&request).unwrap());
    log::trace!("-> broker req   {}", msg);
    stream.write_all(msg.as_bytes())?;

    // Read response using line reader
    let mut reader = BufReader::new(&mut *stream);
    let mut response_line = String::new();
    reader.read_line(&mut response_line)?;

    let response =
      serde_json::from_str::<PermissionBrokerResponse>(response_line.trim())
        .map_err(std::io::Error::other)?;

    log::trace!("<- broker resp  {:?}", response);

    if response.id != id {
      return Err(std::io::Error::other(
        "Permission broker response ID mismatch",
      ));
    }

    let prompt_response = match response.result.as_str() {
      "allow" => BrokerResponse::Allow,
      "deny" => BrokerResponse::Deny {
        message: response.reason,
      },
      _ => {
        return Err(std::io::Error::other(
          "Permission broker unknown result variant",
        ));
      }
    };

    Ok(prompt_response)
  }
}

pub fn maybe_check_with_broker(
  name: &str,
  stringified_value_fn: impl Fn() -> Option<String>,
) -> Option<BrokerResponse> {
  let broker = PERMISSION_BROKER.get()?;

  let resp = match broker.check(name, stringified_value_fn(), None, None) {
    Ok(resp) => resp,
    Err(err) => {
      log::error!("{:?}", err);
      std::process::exit(BROKER_EXIT_CODE);
    }
  };
  Some(resp)
}

/// Asks the broker whether a signal may be sent: a `run` request with a null
/// value and the `kill` details.
pub fn maybe_check_kill_with_broker(
  kill: &BrokerKill<'_>,
) -> Option<BrokerResponse> {
  let broker = PERMISSION_BROKER.get()?;

  let resp = match broker.check("run", None, Some(kill), None) {
    Ok(resp) => resp,
    Err(err) => {
      log::error!("{:?}", err);
      std::process::exit(BROKER_EXIT_CODE);
    }
  };
  Some(resp)
}

/// Asks the broker whether a program may be spawned: a `run` request naming
/// the program, with the `spawn` details. `spawn` is only called when there
/// is a broker, because building it copies the environment.
pub fn maybe_check_spawn_with_broker<'a>(
  program: &str,
  spawn: impl FnOnce() -> BrokerSpawn<'a>,
) -> Option<BrokerResponse> {
  let broker = PERMISSION_BROKER.get()?;

  let spawn = spawn();
  let resp =
    match broker.check("run", Some(program.to_string()), None, Some(&spawn)) {
      Ok(resp) => resp,
      Err(err) => {
        log::error!("{:?}", err);
        std::process::exit(BROKER_EXIT_CODE);
      }
    };
  Some(resp)
}
