// Copyright 2018-2026 the Deno authors. MIT license.

//! Ops used by the conformance test harness (`tests/harness`) to give each
//! `Deno.test` case its own permission set (the `permissions` option).
//!
//! They are only registered with `--enable-testing-features-do-not-use`, as
//! upstream only has them in `deno test`. A pledged set can only narrow the
//! permissions in effect, but restoring brings back the set from before the
//! pledge: a script that pledged before a `Deno.permissions.revoke()` could
//! undo the revocation, and the tokens are sequential, so any code could.

use deno_core::OpState;
use deno_core::op2;
use deno_error::JsErrorBox;
use deno_runtime::deno_permissions::ChildPermissionsArg;
use deno_runtime::deno_permissions::PermissionsContainer;

deno_core::extension!(
  de_test_harness,
  ops = [op_pledge_test_permissions, op_restore_test_permissions],
);

/// The permissions in effect before the current pledge, with its token.
struct PermissionsHolder(u64, PermissionsContainer);

/// Counter for pledge tokens, kept in `OpState` so it is per-isolate.
#[derive(Default)]
struct NextToken(u64);

/// Replaces the active permissions with a child set derived from them and
/// returns a token to hand back to `op_restore_test_permissions`.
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
