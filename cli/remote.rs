// Copyright 2018-2026 the Deno authors. MIT license.

//! Fetching of remote modules over HTTP(S): the HTTP client (`--cert`,
//! `--unsafely-ignore-certificate-errors`, `Content-Encoding`, redirects,
//! proxy environment variables) and the on-disk cache in front of it.

use std::collections::hash_map::DefaultHasher;
use std::hash::Hash;
use std::hash::Hasher;
use std::path::PathBuf;

use crate::import_permissions::FetchError;
use crate::import_permissions::HopCheck;
use crate::import_permissions::failed;
use crate::import_permissions::get_checked;
use deno_core::ModuleSpecifier;
use deno_runtime::deno_tls::SocketUse;
use deno_runtime::deno_tls::TlsClientConfigOptions;
use deno_runtime::deno_tls::create_client_config;

/// A fetched module: its body, its `Content-Type` and the URL it was
/// redirected to, if that differs from the requested one.
pub type Fetched = (Vec<u8>, Option<String>, Option<ModuleSpecifier>);

/// Builds the client remote modules are fetched with. TLS follows the same
/// rules as `fetch()`: the bundled Mozilla roots plus the `--cert` files, or
/// no verification for the hosts of `--unsafely-ignore-certificate-errors`
/// (for all hosts when the list is empty). The proxy environment variables
/// (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`) are honoured by
/// reqwest itself; response bodies are decoded (gzip, brotli, deflate).
pub fn build_client(
  cert_files: &[String],
  unsafely_ignore_certificate_errors: Option<Vec<String>>,
) -> Result<reqwest::Client, String> {
  let ca_certs = cert_files
    .iter()
    .map(|path| {
      std::fs::read(path).map_err(|e| format!("--cert `{path}`: {e}"))
    })
    .collect::<Result<Vec<_>, _>>()?;
  let tls = create_client_config(TlsClientConfigOptions {
    ca_certs,
    unsafely_ignore_certificate_errors,
    socket_use: SocketUse::Http,
    ..Default::default()
  })
  .map_err(|e| format!("TLS configuration: {e}"))?;
  reqwest::Client::builder()
    .use_preconfigured_tls(tls)
    // Redirects are followed by hand so that every hop can be checked against
    // the import permissions (see `import_permissions::get_checked`).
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

/// Cache file name for a remote module.
fn cache_key(specifier: &ModuleSpecifier) -> String {
  let mut hasher = DefaultHasher::new();
  specifier.as_str().hash(&mut hasher);
  format!("{:016x}", hasher.finish())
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

/// Fetches a remote module, through the on-disk cache. Every redirect hop,
/// cached or not, goes through `check`.
pub async fn fetch_remote(
  client: reqwest::Client,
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
  log::info!("Download {specifier}");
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
  let body = response
    .bytes()
    .await
    .map_err(|e| failed(describe(&specifier, &e)))?
    .to_vec();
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
