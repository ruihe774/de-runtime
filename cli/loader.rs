// Copyright 2018-2026 the Deno authors. MIT license.

//! Module loader: `file:`, `http(s):` and `data:` specifiers, TypeScript/JSX
//! transpilation (type stripping only, no type checking), JSON and Wasm
//! modules, import maps and an on-disk cache for remote modules.

use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::HashMap;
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
use deno_error::JsErrorClass;

use crate::import_permissions::ImportPermissions;
use crate::remote::FetchError;
use crate::remote::Fetched;
use crate::remote::HopCheck;
use crate::remote::fetch_remote;
use crate::wording;

type SharedFetch = Shared<LocalBoxFuture<'static, Result<Fetched, FetchError>>>;
/// Remote fetches in progress, so that concurrent imports of the same URL
/// share one request.
pub type InFlight = Rc<RefCell<HashMap<ModuleSpecifier, SharedFetch>>>;

/// Module URL -> (original source text, source map of the emitted code).
pub type Sources = Rc<RefCell<HashMap<String, (Arc<str>, Option<Arc<str>>)>>>;

pub struct Loader {
  pub import_map: Arc<Option<import_map::ImportMap>>,
  pub cache_dir: PathBuf,
  /// Source of the virtual module run by `eval`, with its specifier.
  pub eval_source: Option<(ModuleSpecifier, Arc<String>)>,
  /// A Web Worker's root `blob:` module, captured when the worker was created
  /// (its URL may be revoked before the worker loads it), with its specifier.
  pub main_module_blob:
    Option<(ModuleSpecifier, Arc<deno_runtime::deno_web::Blob>)>,
  /// Resolves `blob:` URLs (e.g. `new Worker(URL.createObjectURL(blob))`).
  pub blob_store: Arc<deno_runtime::deno_web::BlobStore>,
  pub in_flight: InFlight,
  /// Original text and source map of the modules loaded so far, for source
  /// lines and mapped positions in error reports.
  pub sources: Sources,
  /// The client remote modules are fetched with.
  pub http_client: reqwest::Client,
  /// `--unstable-raw-imports`: `with { type: "bytes" | "css" }` is allowed.
  pub raw_imports: bool,
  /// Local modules whose dynamic import failed, with the error. Upstream's
  /// module graph remembers such a failure, so importing the module again
  /// fails the same way even if the file exists by then.
  pub failed_dynamic_imports: Rc<RefCell<HashMap<ModuleSpecifier, String>>>,
  pub imports: Rc<ImportPermissions>,
}

fn err(message: impl std::fmt::Display) -> ModuleLoaderError {
  JsErrorBox::generic(message.to_string())
}

async fn read_source(
  specifier: &ModuleSpecifier,
  cache_dir: &std::path::Path,
  blob_store: &deno_runtime::deno_web::BlobStore,
  in_flight: &InFlight,
  http_client: &reqwest::Client,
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
      let specifier = specifier.clone();
      // The file system is used off the event loop thread.
      let bytes = tokio::task::spawn_blocking(move || {
        wording::read_local(&path, &specifier)
      })
      .await
      .map_err(err)?
      .map_err(err)?;
      Ok((bytes, None, None))
    }
    "http" | "https" => {
      let fetch = {
        let mut map = in_flight.borrow_mut();
        map
          .entry(specifier.clone())
          .or_insert_with(|| {
            fetch_remote(
              http_client.clone(),
              specifier.clone(),
              cache_dir.to_path_buf(),
              check,
            )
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

fn record(
  sources: &Sources,
  specifier: &ModuleSpecifier,
  found: &ModuleSpecifier,
  original: Arc<str>,
  source_map: Option<String>,
) {
  let source_map: Option<Arc<str>> = source_map.map(Into::into);
  let mut sources = sources.borrow_mut();
  sources.insert(found.to_string(), (original.clone(), source_map.clone()));
  if specifier != found {
    sources.insert(specifier.to_string(), (original, source_map));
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

fn transpile(
  parsed: ParsedSource,
) -> Result<(String, Option<String>), ModuleLoaderError> {
  // Decorators are transpiled with TC39 (`Ecma`) semantics, as upstream does
  // when no tsconfig asks for the legacy TypeScript ones. `Default` leaves
  // them as they are, which V8 then rejects.
  let options = deno_ast::TranspileOptions {
    decorators: deno_ast::DecoratorsTranspileOption::Ecma,
    ..Default::default()
  };
  let emitted = parsed
    .transpile(
      &options,
      &Default::default(),
      &deno_ast::EmitOptions {
        source_map: SourceMapOption::Separate,
        ..Default::default()
      },
    )
    .map_err(err)?
    .into_source();
  Ok((emitted.text, emitted.source_map))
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
  let resolved = match (import_map.as_ref(), ModuleSpecifier::parse(referrer)) {
    // Like upstream, an import map has the last word: it maps what it lists,
    // resolves other relative and URL specifiers as usual, and its errors (a
    // `null` entry, a bare specifier it does not list, ...) are final.
    // (The main module is resolved against ".", which is no URL.)
    (Some(import_map), Ok(referrer)) => import_map
      .resolve(specifier, &referrer)
      .map_err(JsErrorBox::from_err)?,
    _ => deno_core::resolve_import(specifier, referrer)
      .map_err(wording::resolve_error)?,
  };
  if matches!(resolved.scheme(), "npm" | "jsr" | "node") {
    return Err(err(format!(
      "`{resolved}` is not supported by de-runtime ({}: specifiers are not implemented)",
      resolved.scheme()
    )));
  }
  Ok(wording::normalize_file_url(resolved))
}

impl ModuleLoader for Loader {
  fn get_source_map(&self, file_name: &str) -> Option<Cow<'_, [u8]>> {
    let sources = self.sources.borrow();
    let map = sources.get(file_name)?.1.as_ref()?;
    Some(Cow::Owned(map.as_bytes().to_vec()))
  }

  /// Reads the map a `sourceMappingURL` comment points to (`data:` URLs are
  /// handled by the runtime itself).
  fn load_external_source_map(&self, url: &str) -> Option<Cow<'_, [u8]>> {
    let url = ModuleSpecifier::parse(url).ok()?;
    let path = url.to_file_path().ok()?;
    std::fs::read(path).ok().map(Cow::Owned)
  }

  /// Like upstream, every source a source map names counts as existing: the
  /// file is not touched, which would leak to a module without read
  /// permission whether a local file exists.
  fn source_map_source_exists(&self, _url: &str) -> Option<bool> {
    Some(true)
  }

  /// The line (0-based) of the original source of `file_name`.
  fn get_source_mapped_source_line(
    &self,
    file_name: &str,
    line: usize,
  ) -> Option<String> {
    if let Some((text, _)) = self.sources.borrow().get(file_name) {
      return text.lines().nth(line).map(String::from);
    }
    // A file a source map points to that was not loaded itself.
    let path = ModuleSpecifier::parse(file_name)
      .ok()?
      .to_file_path()
      .ok()?;
    let text = std::fs::read_to_string(path).ok()?;
    text.lines().nth(line).map(String::from)
  }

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
    // `maybe_referrer` is source-mapped and only says where the import is;
    // decisions use the real importer (see `ModuleLoadOptions::importer`).
    let importer = options.importer.clone();
    if let Err(e) = self.imports.check_load(
      specifier,
      importer.as_ref(),
      maybe_referrer,
      options.is_dynamic_import,
    ) {
      return ModuleLoadResponse::Sync(Err(e));
    }
    let imports = self.imports.clone();
    let import_map = self.import_map.clone();
    let check: HopCheck = {
      let imports = imports.clone();
      let importer = importer.clone();
      let referrer = maybe_referrer.cloned();
      let is_dynamic = options.is_dynamic_import;
      Rc::new(move |hop| {
        imports
          .check_redirect(hop, importer.as_ref(), referrer.as_ref(), is_dynamic)
          .map_err(|e| e.to_string())
      })
    };
    let specifier = specifier.clone();
    let cache_dir = self.cache_dir.clone();
    let blob_store = self.blob_store.clone();
    let in_flight = self.in_flight.clone();
    let sources = self.sources.clone();
    let http_client = self.http_client.clone();
    let failed_dynamic_imports = self.failed_dynamic_imports.clone();
    let referrer = maybe_referrer.cloned();
    let is_static = importer.is_some();
    if !self.raw_imports
      && let Some(message) = wording::unstable_raw_import(
        &specifier,
        &options.requested_module_type,
        is_static,
        referrer.as_ref(),
      )
    {
      return ModuleLoadResponse::Sync(Err(err(message)));
    }
    if options.is_dynamic_import
      && let Some(message) =
        failed_dynamic_imports.borrow().get(&specifier).cloned()
    {
      return ModuleLoadResponse::Sync(Err(err(wording::with_at(
        message,
        referrer.as_ref(),
      ))));
    }
    let eval_source = self
      .eval_source
      .as_ref()
      .filter(|(url, _)| *url == specifier)
      .map(|(_, code)| code.as_bytes().to_vec());
    let main_module_blob = self
      .main_module_blob
      .as_ref()
      .filter(|(url, _)| *url == specifier)
      .map(|(_, blob)| blob.clone());
    ModuleLoadResponse::Async(
      async move {
        let (bytes, content_type, found) = match (eval_source, main_module_blob)
        {
          (Some(bytes), _) => (bytes, None, None),
          (None, Some(blob)) => {
            (blob.read_all().await, Some(blob.media_type.clone()), None)
          }
          (None, None) => {
            read_source(
              &specifier,
              &cache_dir,
              &blob_store,
              &in_flight,
              &http_client,
              check,
            )
            .await
            .map_err(|e| {
              if options.is_dynamic_import && specifier.scheme() == "file" {
                failed_dynamic_imports
                  .borrow_mut()
                  .insert(specifier.clone(), e.to_string());
              }
              // A denied import already names the importer (see
              // `ImportPermissions::check_redirect`) and stays a TypeError.
              if JsErrorClass::get_class(&e) == "TypeError" {
                JsErrorBox::type_error(e.to_string())
              } else {
                err(wording::with_at(e, referrer.as_ref()))
              }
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
        let text = |bytes: Vec<u8>| -> String {
          String::from_utf8_lossy(&bytes).into_owned()
        };
        // `with { type: "text" | "bytes" | "css" }` imports any file as that
        // type, whatever its extension or content type (as upstream, which
        // loads them as assets): the content is never run as a module.
        let text_without_bom = |bytes: Vec<u8>| -> String {
          let mut text = text(bytes);
          if text.starts_with('\u{feff}') {
            text.remove(0);
          }
          text
        };
        match &options.requested_module_type {
          RequestedModuleType::Text => {
            return Ok(ModuleSource::new_with_redirect(
              ModuleType::Text,
              ModuleSourceCode::String(text_without_bom(bytes).into()),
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
          // Evaluated to a `CSSStyleSheet` by the runtime's custom module
          // evaluation callback.
          RequestedModuleType::Other(kind) if &**kind == "css" => {
            return Ok(ModuleSource::new_with_redirect(
              ModuleType::Other(kind.clone()),
              ModuleSourceCode::String(text_without_bom(bytes).into()),
              &specifier,
              &found,
              None,
            ));
          }
          // A module imported as JSON must be JSON: whatever else it is, it
          // is not run.
          RequestedModuleType::Json if media_type != MediaType::Json => {
            return Err(JsErrorBox::type_error(wording::expected_json(
              &found,
              media_type,
              referrer.as_ref(),
            )));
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
                is_static,
                referrer.as_ref(),
              )));
            }
            (
              ModuleType::Json,
              ModuleSourceCode::String(text(bytes).into()),
            )
          }
          MediaType::Wasm => (
            ModuleType::Wasm,
            ModuleSourceCode::Bytes(bytes.into_boxed_slice().into()),
          ),
          // Declaration files only declare types: they transpile to an empty
          // module, which is what upstream runs for them too.
          MediaType::TypeScript
          | MediaType::Mts
          | MediaType::Cts
          | MediaType::Dts
          | MediaType::Dmts
          | MediaType::Dcts
          | MediaType::Tsx
          | MediaType::Jsx => {
            let original: Arc<str> = text(bytes).into();
            let parsed = parse(&found, original.to_string(), media_type)?;
            imports.record_dynamic_imports(&found, &parsed, |s| {
              resolve_specifier(&import_map, s, found.as_str()).ok()
            });
            let (js, source_map) = transpile(parsed)?;
            record(&sources, &specifier, &found, original, source_map);
            (ModuleType::JavaScript, ModuleSourceCode::String(js.into()))
          }
          _ => {
            let code = text(bytes);
            if may_have_dynamic_import(&code)
              && let Ok(parsed) =
                parse(&found, code.clone(), MediaType::JavaScript)
            {
              imports.record_dynamic_imports(&found, &parsed, |s| {
                resolve_specifier(&import_map, s, found.as_str()).ok()
              });
            }
            // Positions are in the text itself (a `sourceMappingURL` comment
            // is the runtime's business), only the source line is needed.
            record(&sources, &specifier, &found, code.as_str().into(), None);
            (ModuleType::JavaScript, ModuleSourceCode::String(code.into()))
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
