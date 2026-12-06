// Copyright 2018-2026 the Deno authors. MIT license.

//! TypeScript/JSX transpilation for de-runtime, on oxc: type stripping
//! (no type checking), enums and namespaces, JSX, and a source map of the
//! emitted code. Only what the runtime uses is exposed; oxc's types (and its
//! arena) stay inside this crate, so an oxc upgrade is contained here.

use std::path::Path;

use oxc_allocator::Allocator;
use oxc_ast::ast::AccessorProperty;
use oxc_ast::ast::Decorator;
use oxc_ast::ast::Expression;
use oxc_ast::ast::ImportExpression;
use oxc_ast::ast::Program;
use oxc_ast_visit::Visit;
use oxc_ast_visit::walk;
use oxc_codegen::Codegen;
use oxc_codegen::CodegenOptions;
use oxc_codegen::IndentChar;
use oxc_diagnostics::OxcDiagnostic;
use oxc_diagnostics::Severity;
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::GetSpan;
use oxc_span::SourceType;
use oxc_transformer::JsxRuntime;
use oxc_transformer::TransformOptions;
use oxc_transformer::Transformer;

pub use deno_media_type::MediaType;

/// What to do with decorators (`@dec class C {}`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Decorators {
  /// Leave them as written. V8 does not parse decorators, so this is only
  /// for sources known to have none.
  #[default]
  Preserve,
  /// TC39 decorators (proposal-decorators). Lowering them needs oxc's
  /// standard-decorator transform (oxc-project/oxc#9170), which has not been
  /// released: until it is, a module with decorators is rejected with an
  /// error naming the first one.
  Ecma,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
  pub decorators: Decorators,
  /// Produce a source map (JSON) of the emitted code.
  pub source_map: bool,
  /// Keep every import that is not `import type`, even if unused (like
  /// TypeScript's `verbatimModuleSyntax`).
  pub verbatim_imports: bool,
  /// Escape every non-ASCII character of the output.
  pub ascii_only: bool,
}

#[derive(Debug)]
pub struct Transpiled {
  pub code: String,
  pub source_map: Option<String>,
  /// The specifiers of `import("literal")` and `` import(`literal`) ``, as
  /// written.
  pub dynamic_imports: Vec<String>,
}

#[derive(Debug, thiserror::Error, deno_error::JsError)]
#[class(generic)]
#[error("{message}")]
pub struct TranspileError {
  message: String,
}

impl TranspileError {
  fn at(
    message: impl std::fmt::Display,
    specifier: &str,
    text: &str,
    offset: Option<u32>,
  ) -> Self {
    let Some(offset) = offset else {
      return Self {
        message: format!("{message} in {specifier}"),
      };
    };
    let (line, column, line_text) = position(text, offset as usize);
    let caret = " ".repeat(column - 1);
    Self {
      message: format!(
        "{message} at {specifier}:{line}:{column}\n\n  {line_text}\n  {caret}~"
      ),
    }
  }

  /// Like `at`, without the source line (for errors about a whole comment).
  fn at_position(
    message: impl std::fmt::Display,
    specifier: &str,
    text: &str,
    offset: u32,
  ) -> Self {
    let (line, column, _) = position(text, offset as usize);
    Self {
      message: format!("{message} at {specifier}:{line}:{column}"),
    }
  }

  fn from_diagnostic(
    diagnostic: &OxcDiagnostic,
    specifier: &str,
    text: &str,
  ) -> Self {
    let labels = &diagnostic.labels;
    let offset = labels
      .iter()
      .find(|label| label.primary())
      .or_else(|| labels.first())
      .map(|label| label.offset());
    let mut message = diagnostic.message.to_string();
    if let Some(help) = &diagnostic.help {
      message = format!("{message} ({help})");
    }
    Self::at(message, specifier, text, offset)
  }
}

/// 1-based line and column (in characters) of a byte offset, and its line.
fn position(text: &str, offset: usize) -> (usize, usize, &str) {
  let offset = offset.min(text.len());
  let offset = (0..=offset)
    .rev()
    .find(|&i| text.is_char_boundary(i))
    .unwrap_or(0);
  let line_start = text[..offset].rfind('\n').map_or(0, |i| i + 1);
  let line_end = text[offset..].find('\n').map_or(text.len(), |i| offset + i);
  let line = text[..line_start].matches('\n').count() + 1;
  let column = text[line_start..offset].chars().count() + 1;
  (
    line,
    column,
    text[line_start..line_end].trim_end_matches('\r'),
  )
}

fn source_type(
  specifier: &str,
  media_type: MediaType,
) -> Result<SourceType, TranspileError> {
  let extension = match media_type {
    MediaType::JavaScript | MediaType::Mjs => "mjs",
    MediaType::Cjs => "cjs",
    MediaType::Jsx => "jsx",
    MediaType::TypeScript => "ts",
    MediaType::Mts => "mts",
    MediaType::Cts => "cts",
    MediaType::Dts => "d.ts",
    MediaType::Dmts => "d.mts",
    MediaType::Dcts => "d.cts",
    MediaType::Tsx => "tsx",
    _ => {
      return Err(TranspileError {
        message: format!(
          "{specifier} is not JavaScript or TypeScript ({media_type})"
        ),
      });
    }
  };
  let source_type = SourceType::from_path(format!("module.{extension}"))
    .map_err(|e| TranspileError {
      message: format!("{specifier}: {e:?}"),
    })?;
  // The runtime loads ES modules: a file without `import`/`export` is still
  // one (oxc would otherwise guess "script" for .js/.ts/.tsx and, e.g., emit
  // `require` for the automatic JSX runtime). .cjs/.cts keep their CommonJS
  // goal.
  Ok(if source_type.is_commonjs() {
    source_type
  } else {
    source_type.with_module(true)
  })
}

fn parse<'a>(
  allocator: &'a Allocator,
  specifier: &str,
  text: &'a str,
  media_type: MediaType,
) -> Result<Program<'a>, TranspileError> {
  let ret =
    Parser::new(allocator, text, source_type(specifier, media_type)?).parse();
  if let Some(error) = ret
    .diagnostics
    .iter()
    .find(|d| d.severity == Severity::Error)
  {
    return Err(TranspileError::from_diagnostic(error, specifier, text));
  }
  Ok(ret.program)
}

/// Literal dynamic imports, and the first decorator and auto-accessor of a
/// program (lowest offsets).
#[derive(Default)]
struct Scan {
  dynamic_imports: Vec<String>,
  first_decorator: Option<u32>,
  first_accessor: Option<u32>,
}

fn keep_lowest(slot: &mut Option<u32>, offset: u32) {
  *slot = Some(slot.map_or(offset, |o| o.min(offset)));
}

impl<'a> Visit<'a> for Scan {
  fn visit_decorator(&mut self, it: &Decorator<'a>) {
    keep_lowest(&mut self.first_decorator, it.span.start);
    walk::walk_decorator(self, it);
  }

  fn visit_accessor_property(&mut self, it: &AccessorProperty<'a>) {
    keep_lowest(&mut self.first_accessor, it.span.start);
    walk::walk_accessor_property(self, it);
  }

  fn visit_import_expression(&mut self, it: &ImportExpression<'a>) {
    let specifier = match &it.source {
      Expression::StringLiteral(s) => s.value.as_str(),
      Expression::TemplateLiteral(t)
        if t.expressions.is_empty() && t.quasis.len() == 1 =>
      {
        t.quasis[0].value.cooked.and_then(|c| c.as_str())
      }
      _ => None,
    };
    if let Some(specifier) = specifier {
      self.dynamic_imports.push(specifier.to_string());
    }
    walk::walk_import_expression(self, it);
  }
}

/// The literal dynamic imports of a module that is not transpiled.
pub fn dynamic_imports(
  specifier: &str,
  text: &str,
  media_type: MediaType,
) -> Result<Vec<String>, TranspileError> {
  let allocator = Allocator::default();
  let program = parse(&allocator, specifier, text, media_type)?;
  let mut scan = Scan::default();
  scan.visit_program(&program);
  Ok(scan.dynamic_imports)
}

/// The JSX runtime the file-level pragmas ask for: classic, unless an
/// `@jsxImportSource` asks for the automatic runtime (as in TypeScript and
/// upstream) and no `@jsxRuntime classic` overrides it. `@jsx`/`@jsxFrag`
/// contradict the automatic runtime and are an error with it, as upstream.
/// Like oxc, only the comments before the first statement count. On error,
/// returns the message and the offset of the offending comment.
fn jsx_runtime(
  program: &Program,
  text: &str,
) -> Result<JsxRuntime, (&'static str, u32)> {
  let end = program
    .body
    .first()
    .map_or(program.span.end, |s| s.span().start);
  let mut import_source = false;
  let mut classic = false;
  let mut factory = None;
  for comment in program.comments.iter().filter(|c| c.span.end <= end) {
    let content = comment.content_span().source_text(text);
    let mut words = content
      .split(|c: char| c.is_whitespace() || c == '*')
      .filter(|w| !w.is_empty());
    while let Some(word) = words.next() {
      match word {
        "@jsxImportSource" => import_source = true,
        "@jsxRuntime" => classic = words.next() == Some("classic"),
        "@jsx" => {
          factory.get_or_insert(("pragma", comment.span.start));
        }
        "@jsxFrag" => {
          factory.get_or_insert(("pragmaFrag", comment.span.start));
        }
        _ => {}
      }
    }
  }
  if !import_source || classic {
    return Ok(JsxRuntime::Classic);
  }
  match factory {
    Some(("pragma", offset)) => {
      Err(("pragma cannot be set when runtime is automatic", offset))
    }
    Some((_, offset)) => {
      Err(("pragmaFrag cannot be set when runtime is automatic", offset))
    }
    None => Ok(JsxRuntime::Automatic),
  }
}

/// Transpiles a TypeScript/JSX module to JavaScript. `specifier` names the
/// module in errors and in the source map's `sources`.
pub fn transpile(
  specifier: &str,
  text: &str,
  media_type: MediaType,
  options: &Options,
) -> Result<Transpiled, TranspileError> {
  let allocator = Allocator::default();
  let mut program = parse(&allocator, specifier, text, media_type)?;

  let mut scan = Scan::default();
  scan.visit_program(&program);
  if options.decorators == Decorators::Ecma {
    // Auto-accessors (`accessor x = 1`) belong to the same proposal and V8
    // does not parse them either.
    let unsupported = match (scan.first_decorator, scan.first_accessor) {
      (Some(d), a) if a.is_none_or(|a| d <= a) => Some((
        "TC39 decorators are not supported by this build (waiting for \
         standard-decorator lowering in oxc, oxc-project/oxc#9170)",
        d,
      )),
      (_, Some(a)) => Some((
        "Auto-accessors (`accessor` fields of the TC39 decorators proposal) \
         are not supported by this build (waiting for their lowering in oxc, \
         oxc-project/oxc#9170)",
        a,
      )),
      _ => None,
    };
    if let Some((message, offset)) = unsupported {
      return Err(TranspileError::at(message, specifier, text, Some(offset)));
    }
  }

  let scoping = SemanticBuilder::new()
    .with_enum_eval(true)
    .build(&program)
    .semantic
    .into_scoping();
  let mut transform = TransformOptions::default();
  transform.typescript.only_remove_type_imports = options.verbatim_imports;
  transform.jsx.runtime =
    jsx_runtime(&program, text).map_err(|(message, offset)| {
      TranspileError::at_position(message, specifier, text, offset)
    })?;
  let path = Path::new(specifier);
  let ret = Transformer::new(&allocator, path, &transform)
    .build_with_scoping(scoping, &mut program);
  if let Some(error) = ret
    .diagnostics
    .iter()
    .find(|d| d.severity == Severity::Error)
  {
    return Err(TranspileError::from_diagnostic(error, specifier, text));
  }

  let ret = Codegen::new()
    .with_options(CodegenOptions {
      source_map_path: options.source_map.then(|| path.to_path_buf()),
      // Two spaces, as upstream emits (visible in Function.prototype.toString).
      indent_char: IndentChar::Space,
      indent_width: 2,
      ascii_only: options.ascii_only,
      ..Default::default()
    })
    .build(&program);
  Ok(Transpiled {
    code: ret.code,
    source_map: ret.map.map(|map| map.to_json_string()),
    dynamic_imports: scan.dynamic_imports,
  })
}

#[cfg(test)]
mod tests;
