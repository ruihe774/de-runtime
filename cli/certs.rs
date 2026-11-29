// Copyright 2018-2026 the Deno authors. MIT license.

//! Root certificates for `fetch`, WebSocket and `Deno.connectTls`: the bundled
//! Mozilla roots plus the CA files given with `--cert` (or `DENO_CERT`, see
//! `flags.rs`).

use deno_error::JsErrorBox;
use deno_runtime::deno_tls::RootCertStoreProvider;
use deno_runtime::deno_tls::create_default_root_cert_store;
use deno_runtime::deno_tls::pem_error_to_io;
use deno_runtime::deno_tls::rustls::RootCertStore;
use deno_runtime::deno_tls::rustls::pki_types::CertificateDer;
use deno_runtime::deno_tls::rustls::pki_types::pem::PemObject;

pub struct CertStore(RootCertStore);

impl CertStore {
  pub fn load(cert_files: &[String]) -> Result<Self, String> {
    let mut store = create_default_root_cert_store();
    for path in cert_files {
      let file = std::fs::File::open(path)
        .map_err(|e| format!("Failed opening CA file `{path}`: {e}"))?;
      let mut reader = std::io::BufReader::new(file);
      let mut added = 0;
      for cert in CertificateDer::pem_reader_iter(&mut reader) {
        let cert = cert
          .map_err(|e| format!("CA file `{path}`: {}", pem_error_to_io(e)))?;
        store
          .add(cert)
          .map_err(|e| format!("CA file `{path}`: {e}"))?;
        added += 1;
      }
      if added == 0 {
        return Err(format!("CA file `{path}`: no certificates found"));
      }
    }
    Ok(Self(store))
  }

  pub fn store(&self) -> &RootCertStore {
    &self.0
  }
}

impl RootCertStoreProvider for CertStore {
  fn get_or_try_init(&self) -> Result<&RootCertStore, JsErrorBox> {
    Ok(&self.0)
  }
}
