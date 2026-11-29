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
use deno_ast::ParsedSource;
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

use crate::import_permissions::FetchError;
use crate::import_permissions::HopCheck;
use crate::import_permissions::ImportPermissions;
use crate::import_permissions::failed;
use crate::import_permissions::get_checked;

type Fetched = (Vec<u8>, Option<String>, Option<ModuleSpecifier>);
type SharedFetch = Shared<LocalBoxFuture<'static, Result<Fetched, FetchError>>>;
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
  pub imports: Rc<ImportPermissions>,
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

/// Fetches a remote module, through the on-disk cache. Every redirect hop,
/// cached or not, goes through `check`.
async fn fetch_remote(
  specifier: ModuleSpecifier,
  cache_dir: PathBuf,
  check: HopCheck,
) -> Result<Fetched, FetchError> {
  let key = cache_key(&specifier);
  let body_path = cache_dir.join(&key);
  let type_path = cache_dir.join(format!("{key}.content-type"));
  let found_path = cache_dir.join(format!("{key}.url"));
  if body_path.exists() {
    let body = std::fs::read(&body_path).map_err(failed)?;
    // One redirect target per line, the last one is where the module is.
    let hops: Vec<ModuleSpecifier> = std::fs::read_to_string(&found_path)
      .unwrap_or_default()
      .lines()
      .filter_map(|url| ModuleSpecifier::parse(url).ok())
      .collect();
    for hop in &hops {
      check(hop).map_err(FetchError::Denied)?;
    }
    let found = hops.last().cloned().map(|mut url| {
      url.set_fragment(specifier.fragment());
      url
    });
    return Ok((body, std::fs::read_to_string(&type_path).ok(), found));
  }
  let client = reqwest::Client::builder()
    .redirect(reqwest::redirect::Policy::none())
    .build()
    .map_err(failed)?;
  let (response, hops) = get_checked(&client, &specifier, &check).await?;
  let response = response.error_for_status().map_err(failed)?;
  // Relative imports of a module that was redirected resolve against the URL
  // it ended up at (keep the requested fragment).
  let found = hops.last().cloned().map(|mut url| {
    url.set_fragment(specifier.fragment());
    url
  });
  let content_type = response
    .headers()
    .get("content-type")
    .and_then(|v| v.to_str().ok())
    .map(String::from);
  let body = response.bytes().await.map_err(failed)?.to_vec();
  // The cache is best effort.
  let _ = std::fs::create_dir_all(&cache_dir);
  let _ = std::fs::write(&body_path, &body);
  if let Some(ct) = &content_type {
    let _ = std::fs::write(&type_path, ct);
  }
  if !hops.is_empty() {
    let lines: Vec<&str> = hops.iter().map(|hop| hop.as_str()).collect();
    let _ = std::fs::write(&found_path, lines.join("\n"));
  }
  Ok((body, content_type, found))
}

async fn read_source(
  specifier: &ModuleSpecifier,
  cache_dir: &std::path::Path,
  blob_store: &deno_runtime::deno_web::BlobStore,
  in_flight: &InFlight,
  check: HopCheck,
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
      Ok((std::fs::read(path).map_err(err)?, None, None))
    }
    "http" | "https" => {
      let fetch = {
        let mut map = in_flight.borrow_mut();
        map
          .entry(specifier.clone())
          .or_insert_with(|| {
            fetch_remote(specifier.clone(), cache_dir.to_path_buf(), check)
              .boxed_local()
              .shared()
          })
          .clone()
      };
      let result = fetch.await;
      in_flight.borrow_mut().remove(specifier);
      Ok(result?)
    }
    "data" => {
      let data =
        deno_media_type::data_url::RawDataUrl::parse(specifier).map_err(err)?;
      Ok((data.bytes.to_vec(), Some(data.mime_type.clone()), None))
    }
    scheme => Err(err(format!("unsupported scheme `{scheme}`"))),
  }
}

fn parse(
  specifier: &ModuleSpecifier,
  text: String,
  media_type: MediaType,
) -> Result<ParsedSource, ModuleLoaderError> {
  deno_ast::parse_module(ParseParams {
    specifier: specifier.clone(),
    text: text.into(),
    media_type,
    capture_tokens: false,
    scope_analysis: false,
    maybe_syntax: None,
  })
  .map_err(err)
}

fn transpile(parsed: ParsedSource) -> Result<String, ModuleLoaderError> {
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

/// Whether `text` may contain a dynamic `import(...)`: the keyword followed
/// by `(`. Saves parsing the modules that cannot.
fn may_have_dynamic_import(text: &str) -> bool {
  text
    .match_indices("import")
    .any(|(i, _)| text[i + "import".len()..].trim_start().starts_with('('))
}

fn resolve_specifier(
  import_map: &Option<import_map::ImportMap>,
  specifier: &str,
  referrer: &str,
) -> ModuleResolveResponse {
  if let Some(import_map) = import_map.as_ref()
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

impl ModuleLoader for Loader {
  fn resolve(
    &self,
    specifier: &str,
    referrer: &str,
    _kind: ResolutionKind,
  ) -> ModuleResolveResponse {
    resolve_specifier(&self.import_map, specifier, referrer)
  }

  fn load(
    &self,
    specifier: &ModuleSpecifier,
    maybe_referrer: Option<&ModuleLoadReferrer>,
    options: ModuleLoadOptions,
  ) -> ModuleLoadResponse {
    if let Err(e) = self.imports.check_load(
      specifier,
      maybe_referrer,
      options.is_dynamic_import,
    ) {
      return ModuleLoadResponse::Sync(Err(e));
    }
    let imports = self.imports.clone();
    let import_map = self.import_map.clone();
    let check: HopCheck = {
      let imports = imports.clone();
      let referrer = maybe_referrer.cloned();
      let is_dynamic = options.is_dynamic_import;
      Rc::new(move |hop| {
        imports
          .check_redirect(hop, referrer.as_ref(), is_dynamic)
          .map_err(|e| e.to_string())
      })
    };
    let specifier = specifier.clone();
    let cache_dir = self.cache_dir.clone();
    let blob_store = self.blob_store.clone();
    let in_flight = self.in_flight.clone();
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
            read_source(&specifier, &cache_dir, &blob_store, &in_flight, check)
              .await?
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
            let parsed = parse(&found, text(bytes)?, media_type)?;
            imports.record_dynamic_imports(&found, &parsed, |s| {
              resolve_specifier(&import_map, s, found.as_str()).ok()
            });
            let js = transpile(parsed)?;
            (ModuleType::JavaScript, ModuleSourceCode::String(js.into()))
          }
          _ => {
            let text = text(bytes)?;
            if may_have_dynamic_import(&text)
              && let Ok(parsed) =
                parse(&found, text.clone(), MediaType::JavaScript)
            {
              imports.record_dynamic_imports(&found, &parsed, |s| {
                resolve_specifier(&import_map, s, found.as_str()).ok()
              });
            }
            (ModuleType::JavaScript, ModuleSourceCode::String(text.into()))
          }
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
