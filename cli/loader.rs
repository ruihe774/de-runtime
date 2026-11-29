// Copyright 2018-2026 the Deno authors. MIT license.

//! Module loader: `file:`, `http(s):` and `data:` specifiers, TypeScript/JSX
//! transpilation (type stripping only, no type checking), JSON and Wasm
//! modules, import maps and an on-disk cache for remote modules.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::Hash;
use std::hash::Hasher;
use std::path::PathBuf;
use std::rc::Rc;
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
use deno_core::futures::future::LocalBoxFuture;
use deno_core::futures::future::Shared;
use deno_error::JsErrorBox;

use crate::wording;

type Fetched = (Vec<u8>, Option<String>, Option<ModuleSpecifier>);
type SharedFetch = Shared<LocalBoxFuture<'static, Result<Fetched, String>>>;
/// Remote fetches in progress, so that concurrent imports of the same URL
/// share one request.
pub type InFlight = Rc<RefCell<HashMap<ModuleSpecifier, SharedFetch>>>;

pub struct Loader {
  pub import_map: Arc<Option<import_map::ImportMap>>,
  pub cache_dir: PathBuf,
  /// Source of the virtual module run by `eval`, with its specifier.
  pub eval_source: Option<(ModuleSpecifier, Arc<String>)>,
  /// Resolves `blob:` URLs (e.g. `new Worker(URL.createObjectURL(blob))`).
  pub blob_store: Arc<deno_runtime::deno_web::BlobStore>,
  pub in_flight: InFlight,
  /// `--unstable-raw-imports`: `with { type: "bytes" | "css" }` is allowed.
  pub raw_imports: bool,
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

/// Fetches a remote module, through the on-disk cache.
async fn fetch_remote(
  specifier: ModuleSpecifier,
  cache_dir: PathBuf,
) -> Result<Fetched, String> {
  let key = cache_key(&specifier);
  let body_path = cache_dir.join(&key);
  let type_path = cache_dir.join(format!("{key}.content-type"));
  let found_path = cache_dir.join(format!("{key}.url"));
  if body_path.exists() {
    let body = std::fs::read(&body_path).map_err(|e| e.to_string())?;
    let found = std::fs::read_to_string(&found_path)
      .ok()
      .and_then(|url| ModuleSpecifier::parse(&url).ok());
    return Ok((body, std::fs::read_to_string(&type_path).ok(), found));
  }
  let response = reqwest::get(specifier.as_str())
    .await
    .map_err(|e| e.to_string())?
    .error_for_status()
    .map_err(|e| e.to_string())?;
  // Relative imports of a module that was redirected resolve against the URL
  // it ended up at (the response URL has no fragment; keep the requested one).
  let found = ModuleSpecifier::parse(response.url().as_str())
    .ok()
    .map(|mut url| {
      url.set_fragment(specifier.fragment());
      url
    })
    .filter(|url| *url != specifier);
  let content_type = response
    .headers()
    .get("content-type")
    .and_then(|v| v.to_str().ok())
    .map(String::from);
  let body = response.bytes().await.map_err(|e| e.to_string())?.to_vec();
  // The cache is best effort.
  let _ = std::fs::create_dir_all(&cache_dir);
  let _ = std::fs::write(&body_path, &body);
  if let Some(ct) = &content_type {
    let _ = std::fs::write(&type_path, ct);
  }
  if let Some(found) = &found {
    let _ = std::fs::write(&found_path, found.as_str());
  }
  Ok((body, content_type, found))
}

async fn read_source(
  specifier: &ModuleSpecifier,
  cache_dir: &std::path::Path,
  blob_store: &deno_runtime::deno_web::BlobStore,
  in_flight: &InFlight,
) -> Result<Fetched, ModuleLoaderError> {
  match specifier.scheme() {
    "blob" => {
      let blob = blob_store
        .get_object_url(specifier.clone())
        .ok_or_else(|| err(format!("blob URL `{specifier}` not found")))?;
      Ok((blob.read_all().await, Some(blob.media_type.clone()), None))
    }
    "file" => {
      let path = specifier.to_file_path().map_err(|_| err("bad file URL"))?;
      Ok((
        wording::read_local(&path, specifier).map_err(err)?,
        None,
        None,
      ))
    }
    "http" | "https" => {
      let fetch = {
        let mut map = in_flight.borrow_mut();
        map
          .entry(specifier.clone())
          .or_insert_with(|| {
            fetch_remote(specifier.clone(), cache_dir.to_path_buf())
              .boxed_local()
              .shared()
          })
          .clone()
      };
      let result = fetch.await;
      in_flight.borrow_mut().remove(specifier);
      result.map_err(err)
    }
    "data" => {
      let data =
        deno_media_type::data_url::RawDataUrl::parse(specifier).map_err(err)?;
      Ok((data.bytes.to_vec(), Some(data.mime_type.clone()), None))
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
      return Ok(wording::normalize_file_url(resolved));
    }
    for prefix in ["npm:", "jsr:", "node:"] {
      if specifier.starts_with(prefix) {
        return Err(err(format!(
          "`{specifier}` is not supported by de-runtime ({prefix} specifiers are not implemented)"
        )));
      }
    }
    deno_core::resolve_import(specifier, referrer)
      .map(wording::normalize_file_url)
      .map_err(wording::resolve_error)
  }

  fn load(
    &self,
    specifier: &ModuleSpecifier,
    maybe_referrer: Option<&ModuleLoadReferrer>,
    options: ModuleLoadOptions,
  ) -> ModuleLoadResponse {
    let specifier = specifier.clone();
    let cache_dir = self.cache_dir.clone();
    let blob_store = self.blob_store.clone();
    let in_flight = self.in_flight.clone();
    let referrer = maybe_referrer.cloned();
    if !self.raw_imports
      && let Some(message) = wording::unstable_raw_import(
        &specifier,
        &options.requested_module_type,
        referrer.as_ref(),
      )
    {
      return ModuleLoadResponse::Sync(Err(err(message)));
    }
    if options.is_dynamic_import
      && let Some(message) = wording::failed_dynamic_import(&specifier)
    {
      return ModuleLoadResponse::Sync(Err(err(wording::with_at(
        message,
        referrer.as_ref(),
      ))));
    }
    if let Some(message) =
      wording::remote_imports_local(&specifier, referrer.as_ref())
    {
      return ModuleLoadResponse::Sync(Err(err(message)));
    }
    let eval_source = self
      .eval_source
      .as_ref()
      .filter(|(url, _)| *url == specifier)
      .map(|(_, code)| code.as_bytes().to_vec());
    ModuleLoadResponse::Async(
      async move {
        let (bytes, content_type, found) = match eval_source {
          Some(bytes) => (bytes, None, None),
          None => {
            read_source(&specifier, &cache_dir, &blob_store, &in_flight)
              .await
              .map_err(|e| {
                if options.is_dynamic_import {
                  wording::remember_failed_dynamic_import(
                    &specifier,
                    e.to_string(),
                  );
                }
                err(wording::with_at(e, referrer.as_ref()))
              })?
          }
        };
        let found = found.unwrap_or_else(|| specifier.clone());
        let media_type = match content_type {
          Some(content_type) if specifier.scheme() != "file" => {
            let headers =
              HashMap::from([("content-type".to_string(), content_type)]);
            MediaType::from_specifier_and_headers(&found, Some(&headers))
          }
          _ => MediaType::from_specifier(&found),
        };
        // Like upstream, a local file without a known extension is TypeScript.
        let media_type =
          if media_type == MediaType::Unknown && found.scheme() == "file" {
            MediaType::TypeScript
          } else {
            media_type
          };
        // Like browsers, decode leniently: invalid UTF-8 becomes U+FFFD and is
        // then a syntax error for JS and JSON, or part of the text.
        let text = |bytes: Vec<u8>| -> Result<String, ModuleLoaderError> {
          Ok(String::from_utf8_lossy(&bytes).into_owned())
        };
        // `with { type: "text" | "bytes" }` imports any file as that type,
        // whatever its extension or content type.
        match options.requested_module_type {
          RequestedModuleType::Text => {
            let mut text = text(bytes)?;
            if text.starts_with('\u{feff}') {
              text.remove(0);
            }
            return Ok(ModuleSource::new_with_redirect(
              ModuleType::Text,
              ModuleSourceCode::String(text.into()),
              &specifier,
              &found,
              None,
            ));
          }
          RequestedModuleType::Bytes => {
            return Ok(ModuleSource::new_with_redirect(
              ModuleType::Bytes,
              ModuleSourceCode::Bytes(bytes.into_boxed_slice().into()),
              &specifier,
              &found,
              None,
            ));
          }
          _ => {}
        }
        // A remote module served as something that is not JavaScript,
        // TypeScript, JSON or Wasm (say `text/plain`) is not a module.
        if media_type == MediaType::Unknown
          && matches!(specifier.scheme(), "http" | "https")
        {
          return Err(err(format!(
            "Expected a JavaScript or TypeScript module, but identified a Unknown module. Importing these types of modules is currently not supported.\n  Specifier: {specifier}"
          )));
        }
        if matches!(
          media_type,
          MediaType::Css
            | MediaType::Html
            | MediaType::Markdown
            | MediaType::Sql
            | MediaType::SourceMap
            | MediaType::Json5
            | MediaType::Jsonc
        ) {
          return Err(err(format!(
            "Expected a JavaScript or TypeScript module, but identified a {media_type:?} module. Importing these types of modules is currently not supported.\n  Specifier: {specifier}"
          )));
        }
        let (module_type, code) = match media_type {
          MediaType::Json => {
            if options.requested_module_type != RequestedModuleType::Json {
              return Err(err(wording::json_without_attribute(
                &found,
                referrer.as_ref(),
              )));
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
            let js = transpile(&found, text(bytes)?, media_type)?;
            (ModuleType::JavaScript, ModuleSourceCode::String(js.into()))
          }
          _ => (
            ModuleType::JavaScript,
            ModuleSourceCode::String(text(bytes)?.into()),
          ),
        };
        Ok(ModuleSource::new_with_redirect(
          module_type,
          code,
          &specifier,
          &found,
          None,
        ))
      }
      .boxed_local(),
    )
  }
}
