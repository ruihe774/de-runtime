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
  assert!(
    version.split('.').count() == 3
      && version.split('.').all(|p| !p.is_empty())
      && version
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'),
    "cli/version.txt must hold a version like 2.9.8, got {version:?}"
  );
  println!("cargo:rustc-env=DENO_VERSION={version}");
}
