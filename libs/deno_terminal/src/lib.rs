// Copyright 2018-2024 the Deno authors. All rights reserved. MIT license.

use std::io::IsTerminal;
use std::sync::atomic::AtomicI8;
use std::sync::atomic::Ordering::{AcqRel, Acquire, Relaxed, Release};

pub mod colors;

struct LazyFlag(AtomicI8);

impl LazyFlag {
  const fn new() -> LazyFlag {
    LazyFlag(AtomicI8::new(-1))
  }

  #[inline]
  fn get_or_init<F: FnOnce() -> bool>(&self, f: F) -> bool {
    match self.0.load(Relaxed) {
      -1 => {
        let t = f();
        self.0.store(t.into(), Relaxed);
        t
      }
      0 => false,
      1 => true,
      _ => unreachable!(),
    }
  }
}

struct SettableFlag(AtomicI8);

impl SettableFlag {
  const fn new() -> SettableFlag {
    SettableFlag(AtomicI8::new(-1))
  }

  #[inline]
  fn get_or_init<F: FnOnce() -> bool>(&self, f: F) -> bool {
    match self.0.load(Relaxed) {
      -1 => {
        let t = f();
        self
          .0
          .compare_exchange(-1, t.into(), AcqRel, Acquire)
          .map_or_else(
            |e| match e {
              0 => false,
              1 => true,
              _ => unreachable!(),
            },
            |_| t,
          )
      }
      0 => false,
      1 => true,
      _ => unreachable!(),
    }
  }

  #[inline]
  fn set(&self, value: bool) {
    self.0.store(value.into(), Release);
  }
}

static IS_STDOUT_TTY: LazyFlag = LazyFlag::new();
static IS_STDERR_TTY: LazyFlag = LazyFlag::new();

pub fn is_stdout_tty() -> bool {
  IS_STDOUT_TTY.get_or_init(|| std::io::stdout().is_terminal())
}

pub fn is_stderr_tty() -> bool {
  IS_STDERR_TTY.get_or_init(|| std::io::stderr().is_terminal())
}
