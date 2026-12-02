// Copyright 2018-2026 the Deno authors. MIT license.

use std::path::Path;

use de_transpile::MediaType;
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
    &source,
    media_type,
    &de_transpile::Options {
      decorators: de_transpile::Decorators::Preserve,
      source_map: cfg!(debug_assertions),
    },
  )
  .map_err(JsErrorBox::from_err)?;

  let maybe_source_map: Option<SourceMapData> =
    transpiled.source_map.map(|sm| sm.into_bytes().into());
  Ok((transpiled.code.into(), maybe_source_map))
}
