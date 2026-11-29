// Copyright 2018-2026 the Deno authors. MIT license.

//! The wording of module resolution and loading errors, as upstream Deno
//! prints them.

use deno_core::ModuleLoadReferrer;
use deno_core::ModuleSpecifier;

/// `\n    at <referrer>:<line>:<col>`, the position of the import statement of a
/// static import. Empty for the main module and for the root of a dynamic
/// import (the loader gets no referrer then; the stack trace has the position).
pub fn at(referrer: Option<&ModuleLoadReferrer>) -> String {
  match referrer {
    Some(r) => format!(
      "\n    at {}:{}:{}",
      r.specifier, r.line_number, r.column_number
    ),
    None => String::new(),
  }
}

/// Appends the position of the import to a load error.
pub fn with_at(
  message: impl std::fmt::Display,
  referrer: Option<&ModuleLoadReferrer>,
) -> String {
  format!("{message}{}", at(referrer))
}

pub fn module_not_found(specifier: &ModuleSpecifier) -> String {
  format!("Module not found \"{specifier}\".")
}

pub fn dir_import(specifier: &ModuleSpecifier) -> String {
  format!(
    "[ERR_UNSUPPORTED_DIR_IMPORT] Directory import '{specifier}' is not supported resolving ES modules"
  )
}

/// Reads a local module, with upstream's errors for a missing file or a
/// directory.
pub fn read_local(
  path: &std::path::Path,
  specifier: &ModuleSpecifier,
) -> Result<Vec<u8>, String> {
  std::fs::read(path).map_err(|e| {
    if e.kind() == std::io::ErrorKind::NotFound {
      module_not_found(specifier)
    } else if path.is_dir() {
      dir_import(specifier)
    } else {
      e.to_string()
    }
  })
}

/// A JSON module that was not imported with `with { type: "json" }`.
/// `referrer` is `None` for the main module and the root of a dynamic import.
pub fn json_without_attribute(
  specifier: &ModuleSpecifier,
  referrer: Option<&ModuleLoadReferrer>,
) -> String {
  if referrer.is_some() {
    with_at(
      format!(
        "Expected a JavaScript or TypeScript module, but identified a Json module. Consider importing Json modules with an import attribute with the type of \"json\".\n  Specifier: {specifier}\n  docs: https://docs.deno.com/examples/importing_json/"
      ),
      referrer,
    )
  } else {
    "Attempted to load JSON module without specifying \"type\": \"json\" attribute in the import statement.".to_string()
  }
}

/// Collapses repeated slashes in the path of a `file:` URL, so that `.//a.js`
/// and `./a.js` are the same module.
pub fn normalize_file_url(mut url: ModuleSpecifier) -> ModuleSpecifier {
  if url.scheme() == "file" && url.path().contains("//") {
    let mut path = String::with_capacity(url.path().len());
    for c in url.path().chars() {
      if !(c == '/' && path.ends_with('/')) {
        path.push(c);
      }
    }
    url.set_path(&path);
  }
  url
}

/// `Import "x" not a dependency` for a bare specifier, upstream's wording.
pub fn resolve_error(
  e: deno_core::ModuleResolutionError,
) -> deno_error::JsErrorBox {
  match e {
    deno_core::ModuleResolutionError::ImportPrefixMissing {
      specifier, ..
    } => deno_error::JsErrorBox::type_error(format!(
      "Import \"{specifier}\" not a dependency"
    )),
    e => deno_error::JsErrorBox::from_err(e),
  }
}

/// A static `with { type: "bytes" | "css" }` import without
/// `--unstable-raw-imports`. (A dynamic one is rejected when the attributes
/// are validated.)
pub fn unstable_raw_import(
  specifier: &ModuleSpecifier,
  requested: &deno_core::RequestedModuleType,
  referrer: Option<&ModuleLoadReferrer>,
) -> Option<String> {
  let kind = match requested {
    deno_core::RequestedModuleType::Bytes => "bytes",
    deno_core::RequestedModuleType::Other(kind) if &**kind == "css" => "css",
    _ => return None,
  };
  referrer?;
  Some(with_at(
    format!(
      "The import attribute type of \"{kind}\" is unsupported.\n  Specifier: {specifier}\n  hint: run with --unstable-raw-imports"
    ),
    referrer,
  ))
}

/// A static import of a local module from a remote one, or of an `http:` module
/// from an `https:` one.
pub fn remote_imports_local(
  specifier: &ModuleSpecifier,
  referrer: Option<&ModuleLoadReferrer>,
) -> Option<String> {
  let r = referrer?;
  if matches!(r.specifier.scheme(), "http" | "https")
    && specifier.scheme() == "file"
  {
    return Some(with_at(
      format!(
        "Remote modules are not allowed to import local modules. Consider using a dynamic import instead.\n  Importing: {specifier}"
      ),
      referrer,
    ));
  }
  if r.specifier.scheme() == "https" && specifier.scheme() == "http" {
    return Some(with_at(
      format!(
        "Modules imported via https are not allowed to import http modules.\n  Importing: {specifier}"
      ),
      referrer,
    ));
  }
  None
}

thread_local! {
  /// Local modules whose dynamic import failed, with the error. Upstream's
  /// module graph remembers such a failure, so importing the module again
  /// fails the same way even if the file exists by then. (Per thread: every
  /// worker has its own.)
  static FAILED_DYNAMIC_IMPORTS: std::cell::RefCell<
    std::collections::HashMap<ModuleSpecifier, String>,
  > = Default::default();
}

pub fn failed_dynamic_import(specifier: &ModuleSpecifier) -> Option<String> {
  FAILED_DYNAMIC_IMPORTS.with(|m| m.borrow().get(specifier).cloned())
}

pub fn remember_failed_dynamic_import(
  specifier: &ModuleSpecifier,
  message: String,
) {
  if specifier.scheme() == "file" {
    FAILED_DYNAMIC_IMPORTS
      .with(|m| m.borrow_mut().insert(specifier.clone(), message));
  }
}
