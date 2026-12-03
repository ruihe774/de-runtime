// Copyright 2018-2026 the Deno authors. MIT license.

use std::collections::HashMap;
use std::collections::HashSet;
use std::path::Path;

pub use de_transpile::ExtKind;
use de_transpile::ExtScriptOptions;
use de_transpile::MediaType;
use de_transpile::Options;
use deno_core::Extension;
use deno_core::ExtensionFileSource;
use deno_core::ExtensionFileSourceCode;
use deno_core::ModuleCodeString;
use deno_core::ModuleName;
use deno_core::SourceMapData;
use deno_error::JsErrorBox;

pub fn maybe_transpile_source(
  name: ModuleName,
  source: ModuleCodeString,
) -> Result<(ModuleCodeString, Option<SourceMapData>), JsErrorBox> {
  let media_type = MediaType::from_path(Path::new(&name));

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
      source_map: cfg!(debug_assertions),
      ..Default::default()
    },
  )
  .map_err(JsErrorBox::from_err)?;

  let maybe_source_map: Option<SourceMapData> =
    transpiled.source_map.map(|sm| sm.into_bytes().into());
  Ok((transpiled.code.into(), maybe_source_map))
}

/// What the build knows about the runtime's own sources: for each specifier,
/// whether the file on disk is TypeScript (the specifier of a `.ts` file stays
/// `….js` when it is registered `with_specifier`) and whether it is a script
/// (`js`, `lazy_loaded_js`) or a real ES module (`esm`, `lazy_loaded_esm`).
#[derive(Default)]
pub struct ExtSources {
  files: HashMap<String, (bool, ExtKind)>,
  scripts: HashSet<String>,
}

fn is_ts_path(path: &str) -> bool {
  matches!(
    MediaType::from_path(Path::new(path)),
    MediaType::TypeScript | MediaType::Mts
  )
}

impl ExtSources {
  pub fn from_extensions(extensions: &[Extension]) -> Self {
    let mut sources = Self::default();
    let mut add = |files: &[ExtensionFileSource], kind: ExtKind| {
      for file in files {
        #[allow(deprecated, reason = "inspecting the deprecated variant")]
        let path = match &file.code {
          ExtensionFileSourceCode::LoadedFromFsDuringSnapshot(p) => p,
          _ => file.specifier,
        };
        sources.insert(file.specifier, is_ts_path(path), kind);
      }
    };
    for ext in extensions {
      add(&ext.js_files, ExtKind::Script);
      add(&ext.lazy_loaded_js_files, ExtKind::Script);
      add(&ext.esm_files, ExtKind::Esm);
      add(&ext.lazy_loaded_esm_files, ExtKind::Esm);
    }
    sources
  }

  pub fn insert(&mut self, specifier: &str, is_ts: bool, kind: ExtKind) {
    if kind == ExtKind::Script {
      self.scripts.insert(specifier.to_string());
    }
    self.files.insert(specifier.to_string(), (is_ts, kind));
  }

  /// The transpiler hook for the sources of these extensions. A TypeScript
  /// file is lowered by `de_transpile::transpile_ext_script`; a JavaScript
  /// file is left alone. A specifier that is not known is judged by its
  /// extension, as in `maybe_transpile_source`.
  pub fn transpile(
    &self,
    name: ModuleName,
    source: ModuleCodeString,
  ) -> Result<(ModuleCodeString, Option<SourceMapData>), JsErrorBox> {
    let Some(&(is_ts, kind)) = self.files.get(name.as_str()) else {
      return maybe_transpile_source(name, source);
    };
    if !is_ts {
      return Ok((source, None));
    }
    let transpiled = de_transpile::transpile_ext_script(
      &name,
      source.as_str(),
      &ExtScriptOptions {
        kind,
        script_specifiers: &self.scripts,
        source_map: cfg!(debug_assertions),
      },
    )
    .map_err(JsErrorBox::from_err)?;
    let maybe_source_map: Option<SourceMapData> =
      transpiled.source_map.map(|sm| sm.into_bytes().into());
    Ok((transpiled.code.into(), maybe_source_map))
  }
}
