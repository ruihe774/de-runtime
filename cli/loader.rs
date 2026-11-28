// Copyright 2018-2026 the Deno authors. MIT license.

//! Module loader: `file:`, `http(s):` and `data:` specifiers, TypeScript/JSX
//! transpilation (type stripping only, no type checking), JSON and Wasm
//! modules, import maps and an on-disk cache for remote modules.

use std::collections::HashMap;
use std::hash::Hash;
use std::hash::Hasher;
use std::path::PathBuf;
use std::sync::Arc;

use deno_ast::MediaType;
use deno_ast::ParseParams;
use deno_ast::SourceMapOption;
use deno_core::ModuleLoadOptions;
use deno_core::ModuleLoadReferrer;
use deno_core::ModuleLoadResponse;
use deno_core::ModuleLoader;
use deno_core::ModuleResolveResponse;
use deno_core::ModuleSource;
use deno_core::ModuleSourceCode;
use deno_core::ModuleSpecifier;
use deno_core::ModuleType;
use deno_core::RequestedModuleType;
use deno_core::ResolutionKind;
use deno_core::error::ModuleLoaderError;
use deno_core::futures::FutureExt;
use deno_error::JsErrorBox;

pub struct Loader {
  pub import_map: Arc<Option<import_map::ImportMap>>,
  pub cache_dir: PathBuf,
  /// Source of the virtual module run by `eval`, with its specifier.
  pub eval_source: Option<(ModuleSpecifier, Arc<String>)>,
  /// Resolves `blob:` URLs (e.g. `new Worker(URL.createObjectURL(blob))`).
  pub blob_store: Arc<deno_runtime::deno_web::BlobStore>,
}

fn err(message: impl std::fmt::Display) -> ModuleLoaderError {
  JsErrorBox::generic(message.to_string())
}

/// Cache file name for a remote module.
fn cache_key(specifier: &ModuleSpecifier) -> String {
  let mut hasher = std::collections::hash_map::DefaultHasher::new();
  specifier.as_str().hash(&mut hasher);
  format!("{:016x}", hasher.finish())
}

async fn read_source(
  specifier: &ModuleSpecifier,
  cache_dir: &std::path::Path,
  blob_store: &deno_runtime::deno_web::BlobStore,
) -> Result<(Vec<u8>, Option<String>), ModuleLoaderError> {
  match specifier.scheme() {
    "blob" => {
      let blob = blob_store
        .get_object_url(specifier.clone())
        .ok_or_else(|| err(format!("blob URL `{specifier}` not found")))?;
      Ok((blob.read_all().await, Some(blob.media_type.clone())))
    }
    "file" => {
      let path = specifier.to_file_path().map_err(|_| err("bad file URL"))?;
      Ok((std::fs::read(path).map_err(err)?, None))
    }
    "http" | "https" => {
      let key = cache_key(specifier);
      let body_path = cache_dir.join(&key);
      let type_path = cache_dir.join(format!("{key}.content-type"));
      if body_path.exists() {
        let body = std::fs::read(&body_path).map_err(err)?;
        return Ok((body, std::fs::read_to_string(&type_path).ok()));
      }
      let response = reqwest::get(specifier.as_str())
        .await
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
      let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
      let body = response.bytes().await.map_err(err)?.to_vec();
      // The cache is best effort.
      let _ = std::fs::create_dir_all(cache_dir);
      let _ = std::fs::write(&body_path, &body);
      if let Some(ct) = &content_type {
        let _ = std::fs::write(&type_path, ct);
      }
      Ok((body, content_type))
    }
    "data" => {
      let data =
        deno_media_type::data_url::RawDataUrl::parse(specifier).map_err(err)?;
      Ok((data.bytes.to_vec(), Some(data.mime_type.clone())))
    }
    scheme => Err(err(format!("unsupported scheme `{scheme}`"))),
  }
}

fn transpile(
  specifier: &ModuleSpecifier,
  text: String,
  media_type: MediaType,
) -> Result<String, ModuleLoaderError> {
  let parsed = deno_ast::parse_module(ParseParams {
    specifier: specifier.clone(),
    text: text.into(),
    media_type,
    capture_tokens: false,
    scope_analysis: false,
    maybe_syntax: None,
  })
  .map_err(err)?;
  let emitted = parsed
    .transpile(
      &Default::default(),
      &Default::default(),
      &deno_ast::EmitOptions {
        source_map: SourceMapOption::None,
        ..Default::default()
      },
    )
    .map_err(err)?
    .into_source();
  Ok(emitted.text)
}

impl ModuleLoader for Loader {
  fn resolve(
    &self,
    specifier: &str,
    referrer: &str,
    _kind: ResolutionKind,
  ) -> ModuleResolveResponse {
    if let Some(import_map) = self.import_map.as_ref()
      && let Ok(referrer) = ModuleSpecifier::parse(referrer)
      && let Ok(resolved) = import_map.resolve(specifier, &referrer)
    {
      return Ok(resolved);
    }
    for prefix in ["npm:", "jsr:", "node:"] {
      if specifier.starts_with(prefix) {
        return Err(err(format!(
          "`{specifier}` is not supported by de-runtime ({prefix} specifiers are not implemented)"
        )));
      }
    }
    deno_core::resolve_import(specifier, referrer).map_err(JsErrorBox::from_err)
  }

  fn load(
    &self,
    specifier: &ModuleSpecifier,
    _maybe_referrer: Option<&ModuleLoadReferrer>,
    options: ModuleLoadOptions,
  ) -> ModuleLoadResponse {
    let specifier = specifier.clone();
    let cache_dir = self.cache_dir.clone();
    let blob_store = self.blob_store.clone();
    let eval_source = self
      .eval_source
      .as_ref()
      .filter(|(url, _)| *url == specifier)
      .map(|(_, code)| code.as_bytes().to_vec());
    ModuleLoadResponse::Async(
      async move {
        let (bytes, content_type) = match eval_source {
          Some(bytes) => (bytes, None),
          None => read_source(&specifier, &cache_dir, &blob_store).await?,
        };
        let media_type = match content_type {
          Some(content_type) if specifier.scheme() != "file" => {
            let headers =
              HashMap::from([("content-type".to_string(), content_type)]);
            MediaType::from_specifier_and_headers(&specifier, Some(&headers))
          }
          _ => MediaType::from_specifier(&specifier),
        };
        let text = |bytes: Vec<u8>| String::from_utf8(bytes).map_err(err);
        let (module_type, code) = match media_type {
          MediaType::Json => {
            if options.requested_module_type != RequestedModuleType::Json {
              return Err(err(
                "JSON modules must be imported with `with { type: \"json\" }`",
              ));
            }
            (
              ModuleType::Json,
              ModuleSourceCode::String(text(bytes)?.into()),
            )
          }
          MediaType::Wasm => (
            ModuleType::Wasm,
            ModuleSourceCode::Bytes(bytes.into_boxed_slice().into()),
          ),
          MediaType::TypeScript
          | MediaType::Mts
          | MediaType::Cts
          | MediaType::Tsx
          | MediaType::Jsx => {
            let js = transpile(&specifier, text(bytes)?, media_type)?;
            (ModuleType::JavaScript, ModuleSourceCode::String(js.into()))
          }
          _ => (
            ModuleType::JavaScript,
            ModuleSourceCode::String(text(bytes)?.into()),
          ),
        };
        Ok(ModuleSource::new(module_type, code, &specifier, None))
      }
      .boxed_local(),
    )
  }
}
