// Copyright 2018-2026 the Deno authors. MIT license.

//! Permission checks for module loading: `--allow-import` / `--deny-import`
//! for remote modules (every redirect hop included), `--allow-read` for
//! dynamic imports of local files, and the "statically analyzable dynamic
//! import" exemption: `import("./lit.js")` with a literal specifier is part of
//! the program as written (upstream preloads it with the module graph), so it
//! needs no read access; `import(expr)` is checked when it runs.
//!
//! Every decision is based on the real importing module, which deno_core
//! passes as `ModuleLoadOptions::importer`, never on the `ModuleLoadReferrer`:
//! that one is source-mapped, and a module's source map can claim any file
//! (say `file:///x.ts` from a remote or `data:` module) as its origin. The
//! referrer only supplies the position for messages.
//!
//! As upstream, `--allow-import`/`--deny-import` match the host and port of the
//! URL, not the address it resolves to, so they are a guard against a program
//! importing from the wrong place, not a defense against DNS rebinding: a host
//! whose DNS is controlled elsewhere can point at an internal address. TLS
//! still has to validate that host's certificate.

use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;

use deno_ast::ModuleSpecifier;
use deno_ast::ParsedSource;
use deno_ast::swc::ast;
use deno_ast::swc::ecma_visit::Visit;
use deno_ast::swc::ecma_visit::VisitWith;
use deno_core::ModuleLoadReferrer;
use deno_core::error::ModuleLoaderError;
use deno_error::JsErrorBox;
use deno_runtime::deno_permissions::CheckSpecifierKind;
use deno_runtime::deno_permissions::PermissionsContainer;
use deno_runtime::deno_permissions::PermissionsOptions;

use crate::wording;

/// Hosts a program may import from without `--allow-import` (upstream's list,
/// `implicit_allow_import` in its `cli/args/mod.rs`).
const DEFAULT_ALLOW_IMPORT: [&str; 7] = [
  "jsr.io:443",
  "deno.land:443",
  "esm.sh:443",
  "raw.esm.sh:443",
  "cdn.jsdelivr.net:443",
  "raw.githubusercontent.com:443",
  "gist.githubusercontent.com:443",
];

/// Fills in the import permission a flag set implies when `--allow-import` is
/// not given, as upstream does: the default hosts plus the host of a remote
/// main module. An explicit `--allow-import` (a list, or none for every host)
/// is used as it is.
pub fn apply_import_defaults(
  options: &mut PermissionsOptions,
  main_module: &ModuleSpecifier,
) {
  if options.allow_import.is_some() {
    return;
  }
  let main_host = match main_module.scheme() {
    "http" | "https" => main_module.host_str().map(|host| {
      format!(
        "{host}:{}",
        main_module.port_or_known_default().unwrap_or(443)
      )
    }),
    _ => None,
  };
  let mut hosts: Vec<String> =
    DEFAULT_ALLOW_IMPORT.iter().map(|h| h.to_string()).collect();
  hosts.extend(main_host);
  options.allow_import = Some(hosts);
}

/// The permission checks of one module loader (the main worker's or a web
/// worker's).
pub struct ImportPermissions {
  /// The worker's own permissions: they govern dynamic imports.
  own: PermissionsContainer,
  /// For a web worker, the permissions of the thread that created it: the
  /// worker's main module and its static imports (the graph the parent
  /// started) are checked against them, as upstream does.
  parent: Option<PermissionsContainer>,
  /// Resolved specifiers of literal dynamic imports in loaded modules.
  analyzed: RefCell<HashSet<ModuleSpecifier>>,
}

impl ImportPermissions {
  pub fn new(
    own: PermissionsContainer,
    parent: Option<PermissionsContainer>,
  ) -> Rc<Self> {
    Rc::new(Self {
      own,
      parent,
      analyzed: Default::default(),
    })
  }

  /// Which permissions and which kind of check apply to a load.
  ///
  /// deno_core reports `is_dynamic_import` for every module of the graph an
  /// `import()` starts, but only the root of it has no importer: its
  /// dependencies are static imports of a module that is already loaded.
  fn select(
    &self,
    specifier: &ModuleSpecifier,
    importer: Option<&ModuleSpecifier>,
    is_dynamic: bool,
  ) -> (&PermissionsContainer, CheckSpecifierKind) {
    let parent = self.parent.as_ref().unwrap_or(&self.own);
    let dynamic_root = is_dynamic && importer.is_none();
    let analyzed = dynamic_root && self.analyzed.borrow().contains(specifier);
    // A web worker's graph started by the parent is checked against the
    // parent's permissions, what the worker imports itself against its own.
    let permissions = if is_dynamic && !analyzed {
      &self.own
    } else {
      parent
    };
    // Whatever a data: or blob: module imports, and a web worker's main
    // module, are not part of a graph the program was started with.
    let from_data =
      importer.is_some_and(|i| matches!(i.scheme(), "data" | "blob"));
    let worker_main =
      importer.is_none() && !is_dynamic && self.parent.is_some();
    if (dynamic_root && !analyzed) || from_data || worker_main {
      (permissions, CheckSpecifierKind::Dynamic)
    } else {
      (permissions, CheckSpecifierKind::Static)
    }
  }

  /// Checks that `specifier`, statically imported by `importer` (`None` for
  /// the root of a load), may be loaded. `referrer` is where the import is:
  /// the error names it (static imports only: a dynamic import has none, its
  /// position is in the stack trace).
  pub fn check_load(
    &self,
    specifier: &ModuleSpecifier,
    importer: Option<&ModuleSpecifier>,
    referrer: Option<&ModuleLoadReferrer>,
    is_dynamic: bool,
  ) -> Result<(), ModuleLoaderError> {
    let location = wording::at(referrer);
    if let Some(importer) = importer {
      let from = importer.scheme();
      if matches!(from, "http" | "https") && specifier.scheme() == "file" {
        return Err(JsErrorBox::type_error(format!(
          "Remote modules are not allowed to import local modules. Consider using a dynamic import instead.\n  Importing: {specifier}{location}"
        )));
      }
      if from == "https" && specifier.scheme() == "http" {
        return Err(JsErrorBox::type_error(format!(
          "Modules imported via https are not allowed to import http modules.\n  Importing: {specifier}{location}"
        )));
      }
    }
    let (permissions, kind) = self.select(specifier, importer, is_dynamic);
    permissions
      .check_specifier(specifier, kind)
      .map_err(|e| JsErrorBox::type_error(format!("{e}{location}")))
  }

  /// Checks a redirect hop of a remote module the same way.
  pub fn check_redirect(
    &self,
    hop: &ModuleSpecifier,
    importer: Option<&ModuleSpecifier>,
    referrer: Option<&ModuleLoadReferrer>,
    is_dynamic: bool,
  ) -> Result<(), ModuleLoaderError> {
    let (permissions, kind) = self.select(hop, importer, is_dynamic);
    permissions.check_specifier(hop, kind).map_err(|e| {
      JsErrorBox::type_error(format!("{e}{}", wording::at(referrer)))
    })
  }

  /// Remembers the literal dynamic imports of a loaded module.
  /// `resolve` turns a specifier as written into the one the loader sees.
  pub fn record_dynamic_imports(
    &self,
    module: &ModuleSpecifier,
    parsed: &ParsedSource,
    resolve: impl Fn(&str) -> Option<ModuleSpecifier>,
  ) {
    if !matches!(module.scheme(), "file" | "http" | "https") {
      return;
    }
    let mut finder = DynamicImports::default();
    parsed.program().visit_with(&mut finder);
    let mut analyzed = self.analyzed.borrow_mut();
    for specifier in finder.specifiers {
      let Some(resolved) = resolve(&specifier) else {
        continue;
      };
      // A remote module may only reach local files through the checked path.
      if module.scheme() != "file" && resolved.scheme() == "file" {
        continue;
      }
      analyzed.insert(resolved);
    }
  }
}

/// Collects the specifiers of `import("literal")` / ``import(`literal`)``.
#[derive(Default)]
struct DynamicImports {
  specifiers: Vec<String>,
}

impl Visit for DynamicImports {
  fn visit_call_expr(&mut self, node: &ast::CallExpr) {
    node.visit_children_with(self);
    if !matches!(node.callee, ast::Callee::Import(_)) {
      return;
    }
    let Some(arg) = node.args.first() else {
      return;
    };
    match &*arg.expr {
      ast::Expr::Lit(ast::Lit::Str(s)) => {
        self
          .specifiers
          .push(s.value.to_atom_lossy().into_owned().to_string());
      }
      ast::Expr::Tpl(tpl) if tpl.exprs.is_empty() && tpl.quasis.len() == 1 => {
        if let Some(cooked) = &tpl.quasis[0].cooked {
          self
            .specifiers
            .push(cooked.to_atom_lossy().into_owned().to_string());
        }
      }
      _ => {}
    }
  }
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
      .map_err(|e| failed(crate::remote::describe(&current, &e)))?;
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
