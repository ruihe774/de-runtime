// Copyright 2018-2026 the Deno authors. MIT license.

use std::collections::HashMap;
use std::rc::Rc;

use crate::fs::File;

/// How an fd's lifetime is managed.
pub enum FdOwnership {
  /// FdTable owns the File; dropping the entry closes the fd.
  /// Used by fs.openSync, stdio fds 0/1/2, etc.
  TableOwned(Rc<dyn File>),
  /// An inherited extra stdio fd (fd >= 3 installed by the Node
  /// `child_process` spawn path) that can be used by node:fs, but may still be
  /// claimed later by libuv APIs such as net.Socket({ fd }).
  ///
  /// The `File` here is a `dup()` of the inherited descriptor, not the original
  /// numeric fd. Dropping this entry closes only the dup, so the original fd
  /// stays open and remains claimable by libuv (this is what lets node:fs and a
  /// later `net.Socket({ fd })` both work). The trade-off is that the original
  /// fd is retained for the process lifetime unless libuv reclaims it, which
  /// differs from Node, where node:fs `autoClose` closes the real fd.
  InheritedExtraStdio(Rc<dyn File>),
  /// A uv handle (e.g. uv_pipe_t) owns the fd; FdTable just tracks
  /// that it exists for duplicate detection. The entry is removed
  /// when uv_close fires, but no file is dropped.
  UvOwned,
}

/// Central table tracking all known file descriptors.
///
/// Both Deno's resource table and Node's fd-based ops use this table
/// to look up files and detect duplicate registrations.
pub struct FdTable {
  entries: HashMap<i32, FdOwnership>,
}

impl FdTable {
  pub fn new() -> Self {
    Self {
      entries: HashMap::new(),
    }
  }

  /// Register a TableOwned fd. Returns false if already registered.
  pub fn register(&mut self, fd: i32, file: Rc<dyn File>) -> bool {
    if self.entries.contains_key(&fd) {
      return false;
    }
    self.entries.insert(fd, FdOwnership::TableOwned(file));
    true
  }

  /// Register an inherited extra stdio fd. Returns false if already registered.
  pub fn register_inherited_extra_stdio(
    &mut self,
    fd: i32,
    file: Rc<dyn File>,
  ) -> bool {
    if self.entries.contains_key(&fd) {
      return false;
    }
    self
      .entries
      .insert(fd, FdOwnership::InheritedExtraStdio(file));
    true
  }

  /// Register a UvOwned fd (tracked but not owned). Returns false if
  /// already registered.
  pub fn register_uv_owned(&mut self, fd: i32) -> bool {
    if self.entries.contains_key(&fd) {
      return false;
    }
    self.entries.insert(fd, FdOwnership::UvOwned);
    true
  }

  /// Get the File for a TableOwned fd. Returns None for UvOwned or missing.
  pub fn get(&self, fd: i32) -> Option<&Rc<dyn File>> {
    match self.entries.get(&fd) {
      Some(FdOwnership::TableOwned(file)) => Some(file),
      Some(FdOwnership::InheritedExtraStdio(file)) => Some(file),
      _ => None,
    }
  }

  /// Remove an fd entry. For TableOwned, returns the File (caller drops
  /// to close). For UvOwned, returns None (uv handle closes the fd).
  pub fn remove(&mut self, fd: i32) -> Option<Rc<dyn File>> {
    match self.entries.remove(&fd) {
      Some(FdOwnership::TableOwned(file)) => Some(file),
      Some(FdOwnership::InheritedExtraStdio(file)) => Some(file),
      Some(FdOwnership::UvOwned) => None,
      None => None,
    }
  }

  /// Check if an fd is registered (either ownership type).
  pub fn contains(&self, fd: i32) -> bool {
    self.entries.contains_key(&fd)
  }

  /// Check if an fd is an inherited extra stdio descriptor.
  pub fn is_inherited_extra_stdio(&self, fd: i32) -> bool {
    matches!(
      self.entries.get(&fd),
      Some(FdOwnership::InheritedExtraStdio(_))
    )
  }

  /// Check whether a libuv stream wrap (`PipeWrap::open`, `TCPWrap::open`)
  /// may adopt `fd`. Stdio fds (0-2) are pre-registered and may be re-opened;
  /// inherited extra stdio fds may be adopted (e.g. via `net.Socket({ fd })`)
  /// and are consumed by `finish_uv_adopt` only once the uv open actually
  /// claims the fd, so a failed open leaves the fd usable by node:fs. Any
  /// other tracked fd is a duplicate.
  ///
  /// Returns `Some(was_inherited)` if adoption may proceed (pass the flag to
  /// `finish_uv_adopt` on success), or `None` if the fd is already tracked
  /// and the caller should reject with `EEXIST`.
  pub fn begin_uv_adopt(&self, fd: i32) -> Option<bool> {
    if self.is_inherited_extra_stdio(fd) {
      Some(true)
    } else if self.contains(fd) && !(0..=2).contains(&fd) {
      None
    } else {
      Some(false)
    }
  }

  /// Record a successful uv adoption started with `begin_uv_adopt`. Drops the
  /// inherited entry if there was one (libuv now owns the original fd; only
  /// the node:fs dup is released, and its close is deferred until any
  /// `Rc<dyn File>` clone held by an in-flight node:fs stream drops), then
  /// tracks the fd as UvOwned so it can't be re-adopted by another wrap.
  pub fn finish_uv_adopt(&mut self, fd: i32, was_inherited: bool) {
    if was_inherited {
      self.remove(fd);
    }
    self.register_uv_owned(fd);
  }
}

impl Default for FdTable {
  fn default() -> Self {
    Self::new()
  }
}

#[cfg(test)]
mod tests {
  use std::rc::Rc;

  use super::FdTable;
  use crate::StdFileResourceInner;
  use crate::fs::File;
  use crate::pipe::pipe;

  /// A `File` backed by the read end of a real pipe, so the table does not
  /// need a temp directory.
  fn test_file() -> Rc<dyn File> {
    let (read, _write) = pipe().unwrap();
    let file: std::fs::File = read.into();
    Rc::new(StdFileResourceInner::file(file, None))
  }

  #[test]
  fn register_and_get_table_owned() {
    let mut table = FdTable::new();
    assert!(!table.contains(7));
    assert!(table.get(7).is_none());
    assert!(table.register(7, test_file()));
    assert!(table.contains(7));
    assert!(table.get(7).is_some());
    // Duplicate registration is rejected and keeps the original entry.
    assert!(!table.register(7, test_file()));
    assert!(table.get(7).is_some());
    assert!(table.remove(7).is_some());
    assert!(!table.contains(7));
    assert!(table.remove(7).is_none());
  }

  #[test]
  fn inherited_extra_stdio_is_visible_but_flagged() {
    let mut table = FdTable::new();
    assert!(table.register_inherited_extra_stdio(5, test_file()));
    assert!(table.is_inherited_extra_stdio(5));
    // `get` returns inherited files too.
    assert!(table.get(5).is_some());
    // Duplicate registration of any kind is rejected.
    assert!(!table.register_inherited_extra_stdio(5, test_file()));
    assert!(!table.register(5, test_file()));
    assert!(!table.register_uv_owned(5));
    // Removing an inherited entry hands back the dup.
    assert!(table.remove(5).is_some());
    assert!(!table.is_inherited_extra_stdio(5));
  }

  #[test]
  fn uv_owned_entries_are_tracked_but_not_returned() {
    let mut table = FdTable::new();
    assert!(table.register_uv_owned(9));
    assert!(table.contains(9));
    assert!(table.get(9).is_none());
    assert!(!table.is_inherited_extra_stdio(9));
    assert!(!table.register_uv_owned(9));
    assert!(!table.register(9, test_file()));
    // No file is returned for UvOwned: the uv handle owns the fd.
    assert!(table.remove(9).is_none());
    assert!(!table.contains(9));
  }

  #[test]
  fn begin_uv_adopt_allows_stdio_and_inherited() {
    let mut table = FdTable::new();
    // Untracked fds may be adopted by a uv wrap.
    assert_eq!(table.begin_uv_adopt(11), Some(false));
    // Stdio fds (0-2) are pre-registered but may be re-opened.
    for fd in 0..=2 {
      table.register(fd, test_file());
      assert_eq!(table.begin_uv_adopt(fd), Some(false));
    }
    // An inherited extra stdio fd may be adopted and is reported as such.
    table.register_inherited_extra_stdio(6, test_file());
    assert_eq!(table.begin_uv_adopt(6), Some(true));
    // Any other tracked fd is a duplicate -> rejected.
    table.register(8, test_file());
    assert_eq!(table.begin_uv_adopt(8), None);
    table.register_uv_owned(12);
    assert_eq!(table.begin_uv_adopt(12), None);
  }

  #[test]
  fn finish_uv_adopt_consumes_inherited_entry() {
    let mut table = FdTable::new();
    table.register_inherited_extra_stdio(6, test_file());
    table.finish_uv_adopt(6, true);
    // The inherited entry is gone and the fd is now tracked as uv-owned.
    assert!(table.contains(6));
    assert!(!table.is_inherited_extra_stdio(6));
    assert!(table.get(6).is_none());

    // Adopting an untracked (or stdio) fd just registers it as uv-owned.
    table.finish_uv_adopt(13, false);
    assert!(table.contains(13));
    assert!(table.get(13).is_none());
  }

  #[test]
  fn default_matches_new() {
    let table = FdTable::default();
    assert!(!table.contains(0));
  }
}
