// Copyright 2018-2026 the Deno authors. MIT license.

//! The current UTC time as RFC 3339 text, for the audit log and the broker.

use jiff::Timestamp;
use jiff::tz::TimeZone;

/// `2026-12-05T10:00:00Z`: whole seconds (truncated), `Z` offset.
pub(crate) fn utc_now_secs() -> String {
  #[allow(
    clippy::disallowed_methods,
    reason = "TODO: support passing in a sys here"
  )]
  let now = Timestamp::now();
  // `from_second` truncates; `round` would round half up to the next second.
  Timestamp::from_second(now.as_second())
    .unwrap_or(now)
    .strftime("%Y-%m-%dT%H:%M:%SZ")
    .to_string()
}

/// `2026-12-05T10:00:00.123456789+00:00`: the fraction is up to
/// nanoseconds and omitted when zero, the offset is `+00:00`.
pub(crate) fn utc_now_rfc3339() -> String {
  #[allow(clippy::disallowed_methods, reason = "TODO: use sys_traits")]
  let now = Timestamp::now();
  now
    .to_zoned_datetime(TimeZone::UTC)
    .strftime("%Y-%m-%dT%H:%M:%S%.f%:z")
    .to_string()
}

#[cfg(test)]
mod tests {
  use super::*;

  fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
  }

  fn check_base(s: &str) {
    let b = s.as_bytes();
    assert!(s.len() >= 19, "{s}");
    assert!(digits(&s[0..4]) && b[4] == b'-', "{s}");
    assert!(digits(&s[5..7]) && b[7] == b'-', "{s}");
    assert!(digits(&s[8..10]) && b[10] == b'T', "{s}");
    assert!(digits(&s[11..13]) && b[13] == b':', "{s}");
    assert!(digits(&s[14..16]) && b[16] == b':', "{s}");
    assert!(digits(&s[17..19]), "{s}");
  }

  #[test]
  fn secs_format() {
    let s = utc_now_secs();
    assert_eq!(s.len(), 20, "{s}");
    assert!(s.ends_with('Z'), "{s}");
    check_base(&s);
  }

  #[test]
  fn rfc3339_format() {
    let s = utc_now_rfc3339();
    let rest = s.strip_suffix("+00:00").unwrap_or_else(|| panic!("{s}"));
    check_base(rest);
    let frac = &rest[19..];
    if !frac.is_empty() {
      assert!(frac.starts_with('.') && digits(&frac[1..]), "{s}");
      assert!(frac.len() <= 10, "{s}");
    }
  }
}
