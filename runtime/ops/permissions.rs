// Copyright 2018-2026 the Deno authors. MIT license.

use ::deno_permissions::ChildPermissionsArg;
use ::deno_permissions::PermissionState;
use ::deno_permissions::PermissionsContainer;
use deno_core::FromV8;
use deno_core::OpState;
use deno_core::ToV8;
use deno_core::op2;
use deno_error::JsErrorBox;

deno_core::extension!(
  deno_permissions,
  ops = [
    op_query_permission,
    op_revoke_permission,
    op_request_permission,
    op_pledge_test_permissions,
    op_restore_test_permissions,
  ],
);

/// The permissions in effect before the current pledge, with its token.
struct PermissionsHolder(u64, PermissionsContainer);

/// Counter for pledge tokens, kept in `OpState` so it is per-isolate.
#[derive(Default)]
struct NextToken(u64);

/// Replaces the active permissions with a child set derived from them and
/// returns a token to hand back to `op_restore_test_permissions`: the
/// `permissions` option of `Deno.test`. A pledged set can only narrow the
/// permissions in effect, but restoring brings back the set from before the
/// pledge, so code that pledged before a `Deno.permissions.revoke()` could undo
/// the revocation, and the tokens are sequential. That is why only the test
/// runner (which imports the ops, and does not start outside `de-runtime test`:
/// see `op_test_enabled`) and the conformance tests (under
/// `--enable-testing-features-do-not-use`) can call them: see `removeImportedOps`
/// in `runtime/js/99_main.ts`.
#[op2]
#[number]
fn op_pledge_test_permissions(
  state: &mut OpState,
  #[serde] args: ChildPermissionsArg,
) -> Result<u64, JsErrorBox> {
  if state.has::<PermissionsHolder>() {
    return Err(JsErrorBox::generic(
      "test permissions were pledged again before the previous pledge was restored",
    ));
  }
  let parent = state.borrow::<PermissionsContainer>().clone();
  let child = parent
    .create_child_permissions(args)
    .map_err(JsErrorBox::from_err)?;
  let token = {
    let next = state.try_borrow_mut::<NextToken>().map(|n| {
      n.0 += 1;
      n.0
    });
    match next {
      Some(token) => token,
      None => {
        state.put(NextToken(1));
        1
      }
    }
  };
  state.put(PermissionsHolder(token, parent));
  state.put::<PermissionsContainer>(child);
  Ok(token)
}

#[op2(fast)]
fn op_restore_test_permissions(
  state: &mut OpState,
  #[number] token: u64,
) -> Result<(), JsErrorBox> {
  match state.try_take::<PermissionsHolder>() {
    Some(PermissionsHolder(stored, parent)) if stored == token => {
      state.put::<PermissionsContainer>(parent);
      Ok(())
    }
    Some(holder) => {
      state.put(holder);
      Err(JsErrorBox::generic(
        "restore test permissions token does not match the stored token",
      ))
    }
    None => Err(JsErrorBox::generic("no test permissions to restore")),
  }
}

#[derive(FromV8)]
pub struct PermissionArgs {
  name: String,
  path: Option<String>,
  host: Option<String>,
  variable: Option<String>,
  kind: Option<String>,
  command: Option<String>,
}

#[derive(ToV8)]
pub struct PermissionStatus {
  state: &'static str,
  partial: bool,
}

impl From<PermissionState> for PermissionStatus {
  fn from(state: PermissionState) -> Self {
    PermissionStatus {
      state: match state {
        PermissionState::Granted | PermissionState::GrantedPartial => "granted",
        PermissionState::Ignored
        | PermissionState::DeniedPartial
        | PermissionState::Denied => "denied",
        PermissionState::Prompt => "prompt",
      },
      partial: state == PermissionState::GrantedPartial,
    }
  }
}

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum PermissionError {
  #[class(reference)]
  #[error("No such permission name: {0}")]
  InvalidPermissionName(String),
  #[class(inherit)]
  #[error("{0}")]
  PathResolve(#[from] ::deno_permissions::PathResolveError),
  #[class(uri)]
  #[error("{0}")]
  NetDescriptorParse(#[from] ::deno_permissions::NetDescriptorParseError),
  #[class(inherit)]
  #[error("{0}")]
  SysDescriptorParse(#[from] ::deno_permissions::SysDescriptorParseError),
  #[class(inherit)]
  #[error("{0}")]
  RunDescriptorParse(#[from] ::deno_permissions::RunDescriptorParseError),
}

#[op2]
pub fn op_query_permission(
  state: &mut OpState,
  #[scoped] args: PermissionArgs,
) -> Result<PermissionStatus, PermissionError> {
  let permissions = state.borrow::<PermissionsContainer>();
  let perm = match args.name.as_ref() {
    "read" => permissions.query_read(args.path.as_deref())?,
    "write" => permissions.query_write(args.path.as_deref())?,
    "net" => permissions.query_net(args.host.as_deref())?,
    "env" => permissions.query_env(args.variable.as_deref()),
    "sys" => permissions.query_sys(args.kind.as_deref())?,
    "run" => permissions.query_run(args.command.as_deref())?,
    "ffi" => permissions.query_ffi(args.path.as_deref())?,
    "import" => permissions.query_import(args.host.as_deref())?,
    _ => return Err(PermissionError::InvalidPermissionName(args.name)),
  };
  Ok(PermissionStatus::from(perm))
}

#[op2]
pub fn op_revoke_permission(
  state: &mut OpState,
  #[scoped] args: PermissionArgs,
) -> Result<PermissionStatus, PermissionError> {
  let permissions = state.borrow::<PermissionsContainer>();
  let perm = match args.name.as_ref() {
    "read" => permissions.revoke_read(args.path.as_deref())?,
    "write" => permissions.revoke_write(args.path.as_deref())?,
    "net" => permissions.revoke_net(args.host.as_deref())?,
    "env" => permissions.revoke_env(args.variable.as_deref()),
    "sys" => permissions.revoke_sys(args.kind.as_deref())?,
    "run" => permissions.revoke_run(args.command.as_deref())?,
    "ffi" => permissions.revoke_ffi(args.path.as_deref())?,
    "import" => permissions.revoke_import(args.host.as_deref())?,
    _ => return Err(PermissionError::InvalidPermissionName(args.name)),
  };
  Ok(PermissionStatus::from(perm))
}

#[op2(stack_trace)]
pub fn op_request_permission(
  state: &mut OpState,
  #[scoped] args: PermissionArgs,
) -> Result<PermissionStatus, PermissionError> {
  let permissions = state.borrow::<PermissionsContainer>();
  let perm = match args.name.as_ref() {
    "read" => permissions.request_read(args.path.as_deref())?,
    "write" => permissions.request_write(args.path.as_deref())?,
    "net" => permissions.request_net(args.host.as_deref())?,
    "env" => permissions.request_env(args.variable.as_deref()),
    "sys" => permissions.request_sys(args.kind.as_deref())?,
    "run" => permissions.request_run(args.command.as_deref())?,
    "ffi" => permissions.request_ffi(args.path.as_deref())?,
    "import" => permissions.request_import(args.host.as_deref())?,
    _ => return Err(PermissionError::InvalidPermissionName(args.name)),
  };
  Ok(PermissionStatus::from(perm))
}
