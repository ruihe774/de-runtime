// Copyright 2018-2026 the Deno authors. MIT license.

//! Lowering of the runtime's own TypeScript ES modules (`ext/`, `runtime/js/`)
//! to the script shape the snapshot builder and `core.loadExtScript` expect.
//!
//! The lowering is done as line-preserving text edits on the original source,
//! guided by the AST and semantic analysis, and the edited text is then
//! transpiled as usual (type stripping). See `transpile_ext_script`.

use std::collections::HashMap;
use std::collections::HashSet;

use oxc_allocator::Allocator;
use oxc_ast::ast::ArrowFunctionExpression;
use oxc_ast::ast::AwaitExpression;
use oxc_ast::ast::BindingIdentifier;
use oxc_ast::ast::Declaration;
use oxc_ast::ast::ForOfStatement;
use oxc_ast::ast::Function;
use oxc_ast::ast::IdentifierReference;
use oxc_ast::ast::ImportDeclaration;
use oxc_ast::ast::ImportDeclarationSpecifier;
use oxc_ast::ast::ImportExpression;
use oxc_ast::ast::ImportOrExportKind;
use oxc_ast::ast::ImportPhase;
use oxc_ast::ast::ModuleDeclaration;
use oxc_ast::ast::ObjectProperty;
use oxc_ast::ast::TSType;
use oxc_ast_visit::Visit;
use oxc_ast_visit::walk;
use oxc_semantic::SemanticBuilder;
use oxc_span::GetSpan;
use oxc_span::Span;
use oxc_syntax::symbol::SymbolFlags;

use crate::MediaType;
use crate::Options;
use crate::TranspileError;
use crate::Transpiled;
use crate::parse;
use crate::transpile;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExtKind {
  /// A `lazy_loaded_js` script: loaded with `core.loadExtScript`, its exports
  /// are the value of the wrapping IIFE.
  Script,
  /// A real ES module (`esm`): imports of scripts are lowered to
  /// `loadExtScript`, everything else is left as written.
  Esm,
}

pub struct ExtScriptOptions<'a> {
  pub kind: ExtKind,
  /// Specifiers of the files that are scripts (not modules), to tell a script
  /// import from a module import in an `Esm` file. Ignored for `Script`.
  pub script_specifiers: &'a HashSet<String>,
  pub source_map: bool,
}

fn sv<'a>(literal: &oxc_ast::ast::StringLiteral<'a>) -> &'a str {
  literal.value.as_str().unwrap_or_default()
}

const CORE_MOD: &str = "ext:core/mod.js";
const CORE_OPS: &str = "ext:core/ops";

enum Target {
  Bootstrap,
  CoreOps,
  Script,
  Real,
}

fn is_plain_ident(name: &str) -> bool {
  let mut chars = name.chars();
  chars
    .next()
    .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
    && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

fn key(name: &str) -> String {
  if is_plain_ident(name) {
    name.to_string()
  } else {
    format!("{name:?}")
  }
}

/// `a` or `a: b` (for an object pattern or literal).
fn prop(name: &str, value: &str) -> String {
  if name == value && is_plain_ident(name) {
    name.to_string()
  } else {
    format!("{}: {value}", key(name))
  }
}

struct Edit {
  span: Span,
  text: String,
}

struct Deferred {
  index: usize,
  specifier: String,
}

impl Deferred {
  fn expr(&self) -> String {
    format!(
      "(__d{} ??= __core.loadExtScript({:?}))",
      self.index, self.specifier
    )
  }
}

#[derive(Default)]
struct Scan {
  type_spans: Vec<Span>,
  shorthand: HashSet<u32>,
  function_depth: usize,
  dynamic_import: Option<u32>,
  top_level_await: Option<u32>,
  /// The span and function nesting of each identifier reference. A class
  /// static block does not count as a function: it runs with the module body.
  references: HashMap<oxc_syntax::reference::ReferenceId, (Span, usize)>,
}

impl<'a> Visit<'a> for Scan {
  fn visit_ts_type(&mut self, it: &TSType<'a>) {
    self.type_spans.push(it.span());
  }

  fn visit_identifier_reference(&mut self, it: &IdentifierReference<'a>) {
    self
      .references
      .insert(it.reference_id(), (it.span, self.function_depth));
  }

  fn visit_object_property(&mut self, it: &ObjectProperty<'a>) {
    if it.shorthand {
      self.shorthand.insert(it.value.span().start);
    }
    walk::walk_object_property(self, it);
  }

  fn visit_function(
    &mut self,
    it: &Function<'a>,
    flags: oxc_syntax::scope::ScopeFlags,
  ) {
    self.function_depth += 1;
    walk::walk_function(self, it, flags);
    self.function_depth -= 1;
  }

  fn visit_arrow_function_expression(
    &mut self,
    it: &ArrowFunctionExpression<'a>,
  ) {
    self.function_depth += 1;
    walk::walk_arrow_function_expression(self, it);
    self.function_depth -= 1;
  }

  fn visit_await_expression(&mut self, it: &AwaitExpression<'a>) {
    if self.function_depth == 0 {
      self.top_level_await.get_or_insert(it.span.start);
    }
    walk::walk_await_expression(self, it);
  }

  fn visit_for_of_statement(&mut self, it: &ForOfStatement<'a>) {
    if it.r#await && self.function_depth == 0 {
      self.top_level_await.get_or_insert(it.span.start);
    }
    walk::walk_for_of_statement(self, it);
  }

  fn visit_import_expression(&mut self, it: &ImportExpression<'a>) {
    self.dynamic_import.get_or_insert(it.span.start);
    walk::walk_import_expression(self, it);
  }
}

#[derive(Default)]
struct BoundNames(Vec<(String, Option<oxc_syntax::symbol::SymbolId>)>);

impl<'a> Visit<'a> for BoundNames {
  fn visit_binding_identifier(&mut self, it: &BindingIdentifier<'a>) {
    self.0.push((it.name.to_string(), it.symbol_id.get()));
  }
}

/// What a script exports.
enum ExportValue {
  /// A binding of the module (maybe a deferred namespace import).
  Local(String),
  /// A property of a loaded module `__rN`.
  Member(usize, String),
  /// The whole loaded module `__rN`.
  Namespace(usize),
}

/// Transpiles a runtime TypeScript module (see [`ExtKind`]).
///
/// For a `Script`, the module becomes
/// `(function () {"use strict"; const __core = __bootstrap.core; <body> return
/// { __proto__: null, <exports> }; })();` and `import`s become
/// `const {…} = __core.loadExtScript(…)` (`ext:core/mod.js` is `__bootstrap`
/// and `ext:core/ops` is `__bootstrap.core.ops`). Line numbers are kept.
///
/// The module must have only named imports/exports, no `import()` and no
/// top-level `await`, and an exported `let`/`var` must not be assigned from a
/// function (exports are a snapshot of the bindings taken when the body is
/// done).
///
/// A source without any import or export is only stripped of its types.
pub fn transpile_ext_script(
  specifier: &str,
  text: &str,
  opts: &ExtScriptOptions,
) -> Result<Transpiled, TranspileError> {
  let transpile_options = Options {
    source_map: opts.source_map,
    verbatim_imports: true,
    ascii_only: true,
    ..Default::default()
  };
  let allocator = Allocator::default();
  let program = parse(&allocator, specifier, text, MediaType::TypeScript)?;
  let is_module = program
    .body
    .iter()
    .any(|s| s.as_module_declaration().is_some());
  if !is_module {
    return transpile(
      specifier,
      text,
      MediaType::TypeScript,
      &transpile_options,
    );
  }

  let err = |message: &str, offset: u32| {
    TranspileError::at(message, specifier, text, Some(offset))
  };
  let semantic = SemanticBuilder::new().build(&program).semantic;
  let scoping = semantic.scoping();
  let mut scan = Scan::default();
  scan.visit_program(&program);
  if let Some(at) = scan.dynamic_import {
    return Err(err(
      "dynamic import() is not supported in runtime modules (use `import \
       defer`)",
      at,
    ));
  }
  if let Some(at) = scan.top_level_await {
    return Err(err("top-level await is not supported", at));
  }

  let is_script = opts.kind == ExtKind::Script;
  let mut edits: Vec<Edit> = Vec::new();
  let mut deferred: Vec<(oxc_syntax::symbol::SymbolId, Deferred)> = Vec::new();
  let mut deferred_names: HashMap<String, usize> = HashMap::new();
  let mut exports: Vec<(String, ExportValue)> = Vec::new();
  let mut export_locals: Vec<(String, u32)> = Vec::new();
  let mut spread = false;
  let mut loaded = 0usize;
  let mut needs_core_import = false;

  let target_of = |source: &str, at: u32| -> Result<Target, TranspileError> {
    if source == CORE_MOD {
      return if is_script {
        Ok(Target::Bootstrap)
      } else {
        Ok(Target::Real)
      };
    }
    if source == CORE_OPS {
      return if is_script {
        Ok(Target::CoreOps)
      } else {
        Ok(Target::Real)
      };
    }
    if source.starts_with("ext:core/") && is_script {
      return Err(err("unknown ext:core module", at));
    }
    if is_script || opts.script_specifiers.contains(source) {
      Ok(Target::Script)
    } else {
      Ok(Target::Real)
    }
  };
  let load = |source: &str| format!("__core.loadExtScript({source:?})");

  for stmt in &program.body {
    let Some(decl) = stmt.as_module_declaration() else {
      continue;
    };
    let span = decl.span();
    match decl {
      ModuleDeclaration::ImportDeclaration(import) => {
        let source = sv(&import.source);
        let import: &ImportDeclaration = import;
        if import.import_kind == ImportOrExportKind::Type {
          edits.push(Edit {
            span,
            text: String::new(),
          });
          continue;
        }
        let target = target_of(source, span.start)?;
        if matches!(target, Target::Real) {
          if import.phase == Some(ImportPhase::Defer) {
            return Err(err(
              "`import defer` of a real ES module is not supported",
              span.start,
            ));
          }
          continue;
        }
        let expr = match target {
          Target::Bootstrap => "__bootstrap".to_string(),
          Target::CoreOps => "__bootstrap.core.ops".to_string(),
          _ => {
            needs_core_import = true;
            load(source)
          }
        };
        let mut replacement = String::new();
        let mut named = Vec::new();
        for spec in import.specifiers.iter().flatten() {
          match spec {
            ImportDeclarationSpecifier::ImportSpecifier(s) => {
              if s.import_kind == ImportOrExportKind::Type {
                continue;
              }
              named
                .push(prop(s.imported.name().as_str(), s.local.name.as_str()));
            }
            ImportDeclarationSpecifier::ImportDefaultSpecifier(s) => {
              return Err(err(
                "default imports are not supported",
                s.span.start,
              ));
            }
            ImportDeclarationSpecifier::ImportNamespaceSpecifier(s) => {
              if import.phase == Some(ImportPhase::Defer) {
                let index = deferred.len();
                let symbol = s.local.symbol_id();
                deferred_names.insert(s.local.name.to_string(), index);
                deferred.push((
                  symbol,
                  Deferred {
                    index,
                    specifier: source.to_string(),
                  },
                ));
                replacement = format!("let __d{index};");
              } else {
                replacement = format!("const {} = {expr};", s.local.name);
              }
            }
          }
        }
        if replacement.is_empty() {
          replacement = if named.is_empty() {
            // `import "x"` or only type specifiers: still loaded.
            match target {
              Target::Script => format!("{expr};"),
              _ => String::new(),
            }
          } else {
            format!("const {{ {} }} = {expr};", named.join(", "))
          };
        }
        edits.push(Edit {
          span,
          text: replacement,
        });
      }
      _ if !is_script => {}
      ModuleDeclaration::ExportDefaultDeclaration(_) => {
        return Err(err("`export default` is not supported", span.start));
      }
      ModuleDeclaration::ExportAllDeclaration(all) => {
        if all.export_kind == ImportOrExportKind::Type {
          edits.push(Edit {
            span,
            text: String::new(),
          });
          continue;
        }
        let source = sv(&all.source);
        if !matches!(target_of(source, span.start)?, Target::Script) {
          return Err(err("cannot re-export from this module", span.start));
        }
        let n = loaded;
        loaded += 1;
        match &all.exported {
          Some(name) => {
            exports.push((name.name().to_string(), ExportValue::Namespace(n)))
          }
          None => {
            spread = true;
            exports.push((String::new(), ExportValue::Namespace(n)));
          }
        }
        edits.push(Edit {
          span,
          text: format!("const __r{n} = {};", load(source)),
        });
      }
      ModuleDeclaration::ExportDeclaration(export) => {
        // `export const x`: drop the `export `, collect the names.
        let declaration = &export.declaration;
        edits.push(Edit {
          span: Span::new(span.start, declaration.span().start),
          text: String::new(),
        });
        let mut names = BoundNames::default();
        match declaration {
          Declaration::VariableDeclaration(v) if !v.declare => {
            for d in &v.declarations {
              names.visit_binding_pattern(&d.id);
            }
          }
          Declaration::FunctionDeclaration(f) if !f.declare => {
            if let Some(id) = &f.id {
              names.visit_binding_identifier(id);
            }
          }
          Declaration::ClassDeclaration(c) if !c.declare => {
            if let Some(id) = &c.id {
              names.visit_binding_identifier(id);
            }
          }
          _ => {}
        }
        for (name, _) in names.0 {
          export_locals.push((name.clone(), span.start));
          if !exports.iter().any(|(e, _)| *e == name) {
            exports.push((name.clone(), ExportValue::Local(name)));
          }
        }
      }
      ModuleDeclaration::ExportNamedDeclaration(named) => {
        edits.push(Edit {
          span,
          text: String::new(),
        });
        if named.export_kind == ImportOrExportKind::Type {
          continue;
        }
        for spec in &named.specifiers {
          if spec.export_kind == ImportOrExportKind::Type {
            continue;
          }
          let exported = spec.exported.name().to_string();
          let local = spec.local.name().to_string();
          if exported == "default" {
            return Err(err(
              "`export default` is not supported",
              spec.span.start,
            ));
          }
          export_locals.push((local.clone(), spec.span.start));
          exports.push((exported, ExportValue::Local(local)));
        }
      }
      ModuleDeclaration::ExportFromDeclaration(from) => {
        if from.export_kind == ImportOrExportKind::Type {
          edits.push(Edit {
            span,
            text: String::new(),
          });
          continue;
        }
        let source = sv(&from.source);
        if !matches!(target_of(source, span.start)?, Target::Script) {
          return Err(err("cannot re-export from this module", span.start));
        }
        let n = loaded;
        loaded += 1;
        edits.push(Edit {
          span,
          text: format!("const __r{n} = {};", load(source)),
        });
        for spec in &from.specifiers {
          if spec.export_kind == ImportOrExportKind::Type {
            continue;
          }
          let exported = spec.exported.name().to_string();
          if exported == "default" || spec.local.name() == "default" {
            return Err(err("`default` is not supported", spec.span.start));
          }
          exports.push((
            exported,
            ExportValue::Member(n, spec.local.name().to_string()),
          ));
        }
      }
      other => {
        return Err(err("unsupported module syntax", other.span().start));
      }
    }
  }

  // Exports are a snapshot of the bindings once the module body has run: an
  // exported `let`/`var` must not be assigned from a function, which may run
  // later (assignments in the body, or in a class static block, are fine).
  for (name, at) in &export_locals {
    let Some(symbol) = scoping.get_root_binding(name.as_str().into()) else {
      continue;
    };
    let flags = scoping.symbol_flags(symbol);
    if flags.intersects(
      SymbolFlags::FunctionScopedVariable
        | SymbolFlags::BlockScopedVariable
        | SymbolFlags::Function
        | SymbolFlags::Class,
    ) && !flags.contains(SymbolFlags::ConstVariable)
      && scoping.get_resolved_reference_ids(symbol).iter().any(|id| {
        scoping.get_reference(*id).is_write()
          && scan.references.get(id).is_some_and(|&(_, depth)| depth > 0)
      })
    {
      return Err(err(
        &format!(
          "exported binding `{name}` is assigned in a function, but exports are a \
           snapshot of the bindings"
        ),
        *at,
      ));
    }
  }

  // References to a deferred namespace load it on first use.
  let removed: Vec<Span> = edits.iter().map(|e| e.span).collect();
  for (symbol, d) in &deferred {
    let expr = d.expr();
    for &reference_id in scoping.get_resolved_reference_ids(*symbol) {
      let reference = scoping.get_reference(reference_id);
      if !reference.is_value() {
        continue;
      }
      let Some(&(span, _)) = scan.references.get(&reference_id) else {
        continue;
      };
      let inside = |s: &Span| s.start <= span.start && span.end <= s.end;
      if scan.type_spans.iter().any(inside) || removed.iter().any(inside) {
        continue;
      }
      let name = &text[span.start as usize..span.end as usize];
      let replacement = if scan.shorthand.contains(&span.start) {
        format!("{name}: {expr}")
      } else {
        expr.clone()
      };
      edits.push(Edit {
        span,
        text: replacement,
      });
    }
  }

  let first = program.body.first().map_or(0, |s| s.span().start);
  if needs_core_import && !is_script {
    edits.push(Edit {
      span: Span::new(first, first),
      text: format!("import {{ core as __core }} from {CORE_MOD:?};"),
    });
  }

  // Apply the edits back to front, keeping the number of lines.
  edits.sort_by_key(|e| (e.span.start, e.span.end));
  let mut out = text.to_string();
  for edit in edits.iter().rev() {
    let (start, end) = (edit.span.start as usize, edit.span.end as usize);
    let newlines = text[start..end].matches('\n').count();
    let mut replacement = edit.text.clone();
    replacement.push_str(&"\n".repeat(newlines));
    out.replace_range(start..end, &replacement);
  }

  if is_script {
    let value = |name: &str| match deferred_names.get(name) {
      Some(&i) => deferred[i].1.expr(),
      None => name.to_string(),
    };
    let mut fields = vec!["__proto__: null".to_string()];
    for (name, v) in &exports {
      fields.push(match v {
        ExportValue::Local(local) => prop(name, &value(local)),
        ExportValue::Member(n, member) => {
          let access = if is_plain_ident(member) {
            format!("__r{n}.{member}")
          } else {
            format!("__r{n}[{member:?}]")
          };
          format!("{}: {access}", key(name))
        }
        ExportValue::Namespace(n) if spread && name.is_empty() => {
          format!("...__r{n}")
        }
        ExportValue::Namespace(n) => format!("{}: __r{n}", key(name)),
      });
    }
    let prefix =
      "(function () {\"use strict\";const __core = __bootstrap.core;";
    let suffix = format!("\nreturn {{ {} }};\n}})();\n", fields.join(", "));
    let at = first as usize;
    // Edits before `first` do not exist (it is the first statement).
    out.insert_str(at, prefix);
    out.push_str(&suffix);
  }

  transpile(specifier, &out, MediaType::TypeScript, &transpile_options)
}
