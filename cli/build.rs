// Copyright 2018-2026 the Deno authors. MIT license.

// Bakes the Deno version this runtime implements into the binary, as upstream
// does (cli/lib/build.rs): `cli/version.txt` is the single source of truth and
// becomes `env!("DENO_VERSION")`. It is what `Deno.version.deno` and the
// `Deno/<version>` user agent report.
fn main() {
  println!("cargo:rerun-if-changed=version.txt");
  let text =
    std::fs::read_to_string("version.txt").expect("cli/version.txt must exist");
  let version = text.trim();
  // `MAJOR.MINOR.PATCH`, optionally with a semver prerelease, which is what
  // an upstream release candidate looks like (`2.10.0-rc.1`).
  let (core, prerelease) = match version.split_once('-') {
    Some((core, prerelease)) => (core, Some(prerelease)),
    None => (version, None),
  };
  let mut parts = core.split('.');
  let number = |part: Option<&str>| {
    part.is_some_and(|part| {
      !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())
    })
  };
  let core_ok = (0..3).all(|_| number(parts.next())) && parts.next().is_none();
  let prerelease_ok = prerelease.is_none_or(|prerelease| {
    !prerelease.is_empty()
      && prerelease
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
  });
  assert!(
    core_ok && prerelease_ok,
    "cli/version.txt must hold a version like 2.9.8 or 2.10.0-rc.1, got {version:?}"
  );
  println!("cargo:rustc-env=DENO_VERSION={version}");
}
