// Copyright 2018-2026 the Deno authors. MIT license.

use std::path::Path;
use std::sync::atomic::AtomicU64;
use std::sync::atomic::Ordering;

use de_transpile::MediaType;
use de_transpile::Options;
use deno_core::ModuleCodeString;
use deno_core::ModuleName;
use deno_core::SourceMapData;
use deno_error::JsErrorBox;

/// The `extension_transpiler` of the snapshot: the runtime's own sources are
/// ES modules written in TypeScript or JavaScript; their types are stripped.
///
/// The name is the specifier (`ext:<ext>/x.js`), which stays `.js` for a `.ts`
/// file on purpose (stack traces keep the names). It therefore cannot say what
/// the file is, and the on-disk path is deliberately not passed down (it would
/// put build-machine paths into the snapshot). Every `ext:` source is parsed as
/// TypeScript instead, which accepts the plain JavaScript ones as well.
pub fn maybe_transpile_source(
  name: ModuleName,
  source: ModuleCodeString,
) -> Result<(ModuleCodeString, Option<SourceMapData>), JsErrorBox> {
  transpile_source(name, source, cfg!(debug_assertions))
}

/// `maybe_transpile_source` for a runtime that collects JS coverage of its own
/// modules into `dir`: it always makes the source map and writes the
/// transpiled code and the map to `<dir>/ext-src/`, which is what
/// `tools/js_coverage_report.ts` maps V8's offsets back with. `None` is the
/// plain `maybe_transpile_source` (with its debug-only source maps).
pub fn maybe_transpile_source_for_coverage(
  dir: Option<&Path>,
  name: ModuleName,
  source: ModuleCodeString,
) -> Result<(ModuleCodeString, Option<SourceMapData>), JsErrorBox> {
  let Some(dir) = dir else {
    return maybe_transpile_source(name, source);
  };
  let spec = name.as_str().to_owned();
  let (code, map) = transpile_source(name, source, true)?;
  if let Some(map) = &map {
    dump_for_coverage(&dir.join("ext-src"), &spec, code.as_str(), map);
  }
  Ok((code, map))
}

/// The files are named after the specifier (see `coverage_file_stem`). Every
/// process that collects writes the same bytes, so a file that already holds
/// them is left alone (a runtime and each of its workers would otherwise
/// rewrite every file), and a changed one is replaced atomically: a process
/// killed mid-write (a test timeout) leaves no truncated file behind.
#[allow(
  clippy::disallowed_methods,
  reason = "coverage always uses the real fs"
)]
fn dump_for_coverage(dir: &Path, name: &str, code: &str, map: &[u8]) {
  fn write_if_changed(path: &Path, data: &[u8]) -> std::io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    if std::fs::read(path).is_ok_and(|old| old == data) {
      return Ok(());
    }
    // Unique per process and per writer, so concurrent writers do not share it.
    let tmp = path.with_extension(format!(
      "{}.{}.tmp",
      std::process::id(),
      COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::write(&tmp, data)
      .and_then(|()| std::fs::rename(&tmp, path))
      .inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
      })
  }

  let stem = coverage_file_stem(name);
  let written = std::fs::create_dir_all(dir)
    .and_then(|()| {
      write_if_changed(&dir.join(format!("{stem}.js")), code.as_bytes())
    })
    .and_then(|()| write_if_changed(&dir.join(format!("{stem}.js.map")), map));
  if let Err(err) = written {
    log::error!("Failed to write the coverage sources of {name}: {err}");
  }
}

/// A file name for a specifier. Injective, so two specifiers never share a
/// file: letters, digits, `.` and `-` stay, every other byte (`_` too) becomes
/// `_xx` (hex).
fn coverage_file_stem(name: &str) -> String {
  let mut stem = String::with_capacity(name.len());
  for b in name.bytes() {
    if b.is_ascii_alphanumeric() || b == b'.' || b == b'-' {
      stem.push(b as char);
    } else {
      stem.push_str(&format!("_{b:02x}"));
    }
  }
  stem
}

fn transpile_source(
  name: ModuleName,
  source: ModuleCodeString,
  source_map: bool,
) -> Result<(ModuleCodeString, Option<SourceMapData>), JsErrorBox> {
  let media_type = MediaType::from_path(Path::new(&name));
  let media_type = match media_type {
    MediaType::JavaScript | MediaType::Mjs if name.starts_with("ext:") => {
      MediaType::TypeScript
    }
    other => other,
  };

  match media_type {
    MediaType::TypeScript => {}
    MediaType::JavaScript | MediaType::Mjs => {
      return Ok((source, None));
    }
    _ => panic!(
      "Unsupported media type for snapshotting {media_type:?} for file {}",
      name
    ),
  }

  let transpiled = de_transpile::transpile(
    &name,
    source.as_str(),
    media_type,
    &Options {
      source_map,
      ascii_only: true,
      ..Default::default()
    },
  )
  .map_err(JsErrorBox::from_err)?;

  let maybe_source_map: Option<SourceMapData> =
    transpiled.source_map.map(|sm| sm.into_bytes().into());
  Ok((transpiled.code.into(), maybe_source_map))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn transpile(name: &'static str, source: &'static str) -> String {
    let (code, _) = maybe_transpile_source(
      ModuleName::from_static(name),
      ModuleCodeString::from_static(source),
    )
    .unwrap();
    code.as_str().to_string()
  }

  #[test]
  fn strips_types_of_ext_sources_named_js() {
    let code = transpile(
      "ext:deno_test/x.js",
      "export function f(a: number, b?: string): any { return a; }\n\
       class C { declare x: number; }\n",
    );
    assert!(!code.contains(": number"), "{code}");
    assert!(!code.contains("b?"), "{code}");
    assert!(!code.contains("declare"), "{code}");
  }

  #[test]
  fn plain_javascript_ext_sources_still_transpile() {
    let code = transpile("ext:deno_test/x.js", "export const a = 1;\n");
    assert!(code.contains("export const a = 1"), "{code}");
  }

  #[test]
  fn output_is_ascii() {
    // The snapshot only accepts 7-bit ASCII sources.
    let code =
      transpile("ext:deno_test/x.js", "export const s = \"\\u00e9\";\n");
    assert!(code.is_ascii(), "{code}");
  }

  #[test]
  fn other_javascript_is_left_alone() {
    let code = transpile("file:///x.js", "const a = 1 /* kept */;\n");
    assert_eq!(code, "const a = 1 /* kept */;\n");
  }
}
