// Copyright 2018-2026 the Deno authors. MIT license.

//! Fetching of remote modules over HTTP(S): the HTTP client (`--cert`,
//! `--unsafely-ignore-certificate-errors`, `Content-Encoding`, redirects,
//! proxy environment variables) and the on-disk cache in front of it.
//!
//! The cache holds two files per module, named after the hex SHA-256 of its
//! URL (without the fragment): `<key>` is the body, `<key>.json` its
//! [`Record`]. Both are written to a temporary file and renamed into place,
//! the record last. An entry is used only when its record parses, names the
//! requested URL, lists http(s) redirect hops only and matches the size and
//! SHA-256 of the body; anything else (an interrupted or concurrent write, a
//! deleted or edited file) is a cache miss and the module is fetched again.

use std::io::Write;
use std::rc::Rc;

use deno_core::error::ModuleLoaderError;
use deno_error::JsErrorBox;
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicU64;
use std::sync::atomic::Ordering;

use crate::version::USER_AGENT;
use deno_core::ModuleSpecifier;
use deno_core::serde::Deserialize;
use deno_core::serde::Serialize;
use deno_core::serde_json;
use deno_runtime::deno_tls::SocketUse;
use deno_runtime::deno_tls::TlsClientConfigOptions;
use deno_runtime::deno_tls::create_client_config;
use deno_runtime::deno_tls::rustls::RootCertStore;

/// A fetched module: its body, its `Content-Type` and the URL it was
/// redirected to, if that differs from the requested one.
pub type Fetched = (Vec<u8>, Option<String>, Option<ModuleSpecifier>);

/// Builds the client remote modules are fetched with. TLS follows the same
/// rules as `fetch()`: the root store (see `certs.rs`), or
/// no verification for the hosts of `--unsafely-ignore-certificate-errors`
/// (for all hosts when the list is empty). The proxy environment variables
/// (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`) are honoured by
/// reqwest itself; response bodies are decoded (gzip, brotli, deflate).
pub fn build_client(
  root_cert_store: &RootCertStore,
  unsafely_ignore_certificate_errors: Option<Vec<String>>,
) -> Result<reqwest::Client, String> {
  let tls = create_client_config(TlsClientConfigOptions {
    root_cert_store: Some(root_cert_store.clone()),
    unsafely_ignore_certificate_errors,
    socket_use: SocketUse::Http,
    ..Default::default()
  })
  .map_err(|e| format!("TLS configuration: {e}"))?;
  reqwest::Client::builder()
    .use_preconfigured_tls(tls)
    // What `fetch` and WebSocket requests send; esm.sh and others pick the
    // build they serve from it.
    .user_agent(USER_AGENT)
    // Redirects are followed by hand so that every hop can be checked against
    // the import permissions (see `get_checked`).
    .redirect(reqwest::redirect::Policy::none())
    .build()
    .map_err(|e| format!("HTTP client: {e}"))
}

/// Warns, once at startup, that certificate validation is off.
pub fn warn_unsafe_certificates(hosts: &Option<Vec<String>>) {
  match hosts {
    Some(hosts) if hosts.is_empty() => log::error!(
      "DANGER: TLS certificate validation is disabled for all hostnames"
    ),
    Some(hosts) => log::error!(
      "DANGER: TLS certificate validation is disabled for: {}",
      hosts.join(",")
    ),
    None => {}
  }
}

/// Version of the [`Record`] layout; a record of another version is a miss.
const RECORD_VERSION: u32 = 1;

/// What the cache knows about a module besides its body (`<key>.json`).
#[derive(Serialize, Deserialize)]
#[serde(crate = "deno_core::serde", rename_all = "camelCase")]
struct Record {
  version: u32,
  /// The requested URL, without its fragment.
  url: String,
  /// The redirect targets, in order: the body came from the last one.
  hops: Vec<String>,
  content_type: Option<String>,
  /// Length and hex SHA-256 of the body file.
  size: u64,
  sha256: String,
}

/// A usable cache entry.
struct Entry {
  body: Vec<u8>,
  content_type: Option<String>,
  hops: Vec<ModuleSpecifier>,
}

fn sha256_hex(bytes: &[u8]) -> String {
  const HEX: &[u8; 16] = b"0123456789abcdef";
  let digest = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, bytes);
  let mut hex = String::with_capacity(digest.as_ref().len() * 2);
  for &byte in digest.as_ref() {
    hex.push(HEX[usize::from(byte >> 4)] as char);
    hex.push(HEX[usize::from(byte & 0xf)] as char);
  }
  hex
}

/// Cache file name for a remote module: the hex SHA-256 of its URL (the
/// fragment is not part of what is fetched, so it is left out).
fn cache_key(url: &ModuleSpecifier) -> String {
  sha256_hex(url.as_str().as_bytes())
}

/// File name of the record of the entry `key`.
fn record_name(key: &str) -> String {
  format!("{key}.json")
}

/// Reads the entry for `url`. `Ok(None)` is a plain miss (no record); an
/// error says why an existing entry cannot be used.
fn read_entry(
  dir: &Path,
  key: &str,
  url: &ModuleSpecifier,
) -> Result<Option<Entry>, String> {
  let record = match std::fs::read(dir.join(record_name(key))) {
    Ok(record) => record,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(e) => return Err(format!("reading the record: {e}")),
  };
  let record: Record = serde_json::from_slice(&record)
    .map_err(|e| format!("unreadable record: {e}"))?;
  if record.version != RECORD_VERSION {
    return Err(format!("record version {}", record.version));
  }
  if record.url != url.as_str() {
    return Err(format!("the record is for `{}`", record.url));
  }
  let hops = record
    .hops
    .iter()
    .map(|hop| match ModuleSpecifier::parse(hop) {
      Ok(hop) if matches!(hop.scheme(), "http" | "https") => Ok(hop),
      _ => Err(format!("bad redirect `{hop}` in the record")),
    })
    .collect::<Result<Vec<_>, _>>()?;
  let body = std::fs::read(dir.join(key))
    .map_err(|e| format!("reading the body: {e}"))?;
  if body.len() as u64 != record.size || sha256_hex(&body) != record.sha256 {
    return Err("the body does not match the record".to_string());
  }
  Ok(Some(Entry {
    body,
    content_type: record.content_type,
    hops,
  }))
}

/// Writes `bytes` to `dir/name` through a unique temporary file in `dir`, so
/// that readers see either the previous file or the complete new one.
fn write_atomically(
  dir: &Path,
  name: &str,
  bytes: &[u8],
) -> std::io::Result<()> {
  static COUNTER: AtomicU64 = AtomicU64::new(0);
  let pid = std::process::id();
  let (temp, mut file) = loop {
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp = dir.join(format!(".{name}.{pid}.{n}.tmp"));
    match std::fs::OpenOptions::new()
      .write(true)
      .create_new(true)
      .open(&temp)
    {
      Ok(file) => break (temp, file),
      // Left behind by an earlier process with the same pid.
      Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
      Err(e) => return Err(e),
    }
  };
  let result = file
    .write_all(bytes)
    .and_then(|()| std::fs::rename(&temp, dir.join(name)));
  if result.is_err() {
    let _ = std::fs::remove_file(&temp);
  }
  result
}

/// Stores an entry: the body first, then the record that makes it usable.
/// No fsync: a body torn by a crash fails the size/SHA-256 check on read.
fn write_entry(
  dir: &Path,
  key: &str,
  record: &Record,
  body: &[u8],
) -> std::io::Result<()> {
  std::fs::create_dir_all(dir)?;
  write_atomically(dir, key, body)?;
  let record = serde_json::to_vec(record).map_err(std::io::Error::other)?;
  write_atomically(dir, &record_name(key), &record)
}

/// Relative imports of a module that was redirected resolve against the URL
/// it ended up at (with the requested fragment).
fn found_url(
  hops: &[ModuleSpecifier],
  specifier: &ModuleSpecifier,
) -> Option<ModuleSpecifier> {
  hops.last().cloned().map(|mut url| {
    url.set_fragment(specifier.fragment());
    url
  })
}

/// The error message of a failed request, with its causes numbered like
/// upstream (the first one shows the whole chain).
pub fn describe(specifier: &ModuleSpecifier, error: &reqwest::Error) -> String {
  let mut causes = vec![error.to_string()];
  let mut source = std::error::Error::source(error);
  while let Some(cause) = source {
    causes.push(cause.to_string());
    source = cause.source();
  }
  let mut message = format!("Import '{specifier}' failed.");
  message.push_str(&format!("\n    0: {}", causes.join(": ")));
  for (index, cause) in causes.iter().enumerate().skip(1) {
    message.push_str(&format!("\n    {index}: {cause}"));
  }
  message
}

/// Checks a redirect hop of a remote module against the import permissions.
pub type HopCheck = Rc<dyn Fn(&ModuleSpecifier) -> Result<(), String>>;

#[derive(Clone)]
pub enum FetchError {
  /// An import permission check failed.
  Denied(String),
  Failed(String),
}

impl From<FetchError> for ModuleLoaderError {
  fn from(e: FetchError) -> Self {
    match e {
      FetchError::Denied(message) => JsErrorBox::type_error(message),
      FetchError::Failed(message) => JsErrorBox::generic(message),
    }
  }
}

pub fn failed(e: impl std::fmt::Display) -> FetchError {
  FetchError::Failed(e.to_string())
}

const MAX_REDIRECTS: usize = 10;

/// GET with the redirects followed by hand: every hop must pass `check`
/// (reqwest's own policy would fetch from a host that is not allowed).
/// Returns the final response and the hops (the redirect targets, in order).
pub async fn get_checked(
  client: &reqwest::Client,
  url: &ModuleSpecifier,
  check: &HopCheck,
) -> Result<(reqwest::Response, Vec<ModuleSpecifier>), FetchError> {
  let mut current = url.clone();
  let mut hops = Vec::new();
  loop {
    let response = client
      .get(current.as_str())
      .send()
      .await
      .map_err(|e| failed(describe(&current, &e)))?;
    let location = response
      .status()
      .is_redirection()
      .then(|| response.headers().get(reqwest::header::LOCATION))
      .flatten();
    let Some(location) = location else {
      return Ok((response, hops));
    };
    if hops.len() == MAX_REDIRECTS {
      return Err(failed("too many redirects"));
    }
    let next = location
      .to_str()
      .map_err(failed)
      .and_then(|l| current.join(l).map_err(failed))?;
    if !matches!(next.scheme(), "http" | "https") {
      return Err(failed(format!("redirect to `{next}` is not supported")));
    }
    check(&next).map_err(FetchError::Denied)?;
    log::info!("Download {next}");
    hops.push(next.clone());
    current = next;
  }
}

/// Fetches a remote module, through the on-disk cache. Every redirect hop,
/// cached or not, goes through `check`.
pub async fn fetch_remote(
  client: reqwest::Client,
  specifier: ModuleSpecifier,
  cache_dir: PathBuf,
  check: HopCheck,
) -> Result<Fetched, FetchError> {
  let mut url = specifier.clone();
  url.set_fragment(None);
  let key = cache_key(&url);

  // The file system is used off the event loop thread.
  let cached = {
    let (dir, key, url) = (cache_dir.clone(), key.clone(), url.clone());
    tokio::task::spawn_blocking(move || read_entry(&dir, &key, &url)).await
  };
  match cached {
    Ok(Ok(Some(entry))) => {
      // The redirects are checked against this run's permissions.
      for hop in &entry.hops {
        check(hop).map_err(FetchError::Denied)?;
      }
      let found = found_url(&entry.hops, &specifier);
      return Ok((entry.body, entry.content_type, found));
    }
    Ok(Ok(None)) => {}
    Ok(Err(reason)) => {
      log::debug!("Ignoring the cache entry of {url}: {reason}");
    }
    Err(e) => log::debug!("Reading the cache entry of {url}: {e}"),
  }

  log::info!("Download {specifier}");
  let (response, hops) = get_checked(&client, &specifier, &check).await?;
  let status = response.status();
  // `get_checked` follows the redirects that have a `Location`.
  if status.is_redirection() && status != reqwest::StatusCode::NOT_MODIFIED {
    return Err(failed(format!(
      "Import '{specifier}' failed: the {status} response of '{}' has no Location header",
      response.url()
    )));
  }
  if status == reqwest::StatusCode::NOT_FOUND {
    // Like upstream, a missing module is "Module not found", not a bare
    // status error.
    return Err(failed(format!("Module not found \"{}\".", response.url())));
  }
  let response = response.error_for_status().map_err(failed)?;
  // Only a complete body is a module (no Range header is sent).
  if !status.is_success() || status == reqwest::StatusCode::PARTIAL_CONTENT {
    return Err(failed(format!(
      "Import '{specifier}' failed: unexpected {status} response of '{}'",
      response.url()
    )));
  }
  let found = found_url(&hops, &specifier);
  let content_type = response
    .headers()
    .get("content-type")
    .and_then(|v| v.to_str().ok())
    .map(String::from);
  let body = response
    .bytes()
    .await
    .map_err(|e| failed(describe(&specifier, &e)))?
    .to_vec();

  // The cache is best effort: a failed write only costs a download next time.
  let record = Record {
    version: RECORD_VERSION,
    url: url.to_string(),
    hops: hops.iter().map(|hop| hop.to_string()).collect(),
    content_type: content_type.clone(),
    size: body.len() as u64,
    sha256: sha256_hex(&body),
  };
  let body = Arc::new(body);
  let written = {
    let body = body.clone();
    tokio::task::spawn_blocking(move || {
      write_entry(&cache_dir, &key, &record, &body)
    })
    .await
  };
  match written {
    Ok(Ok(())) => {}
    Ok(Err(e)) => log::debug!("Caching {url}: {e}"),
    Err(e) => log::debug!("Caching {url}: {e}"),
  }
  let body = Arc::try_unwrap(body).unwrap_or_else(|body| body.to_vec());
  Ok((body, content_type, found))
}
