// Copyright 2023 Divy Srivastava <dj.srivastava23@gmail.com>
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/// Checks whether a status code may appear in a received Close frame
/// (RFC 6455 section 7.4): the registered codes that are sent on the wire plus
/// the registered (3000-3999) and private (4000-4999) ranges. 1004-1006, 1014
/// and 1015 are reserved and must never be sent.
pub(crate) fn is_allowed(code: u16) -> bool {
  matches!(code, 1000..=1003 | 1007..=1013 | 3000..=4999)
}

#[cfg(test)]
mod tests {
  use super::is_allowed;

  #[test]
  fn allowed_codes() {
    for code in [1000, 1001, 1002, 1003, 1007, 1011, 1013, 3000, 4999] {
      assert!(is_allowed(code), "{code}");
    }
  }

  #[test]
  fn disallowed_codes() {
    for code in [0, 999, 1004, 1005, 1006, 1014, 1015, 1016, 2999, 5000] {
      assert!(!is_allowed(code), "{code}");
    }
  }
}
