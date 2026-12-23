// Copyright 2018-2026 the Deno authors. MIT license.

//! oxc's lowered decorators import their helpers from
//! `@oxc-project/runtime`. There is no such package at run time, so the
//! imports are removed and the helpers appended to the module, as function
//! declarations: these are hoisted, so decorators can call them, and the
//! lines of the module, and with them the source map, stay where they are.

use std::fmt::Write;

use oxc_ast::ast::Argument;
use oxc_ast::ast::Expression;
use oxc_ast::ast::ImportDeclarationSpecifier;
use oxc_ast::ast::Program;
use oxc_ast::ast::Statement;

/// The module name the transformer is told to import helpers from. No source
/// can plausibly name it.
pub const MODULE: &str = "\0de-transpile";

macro_rules! helpers {
  ($($name:literal),+ $(,)?) => {
    &[$(($name, include_str!(concat!("helpers/", $name, ".js")))),+]
  };
}

const HELPERS: &[(&str, &str)] = helpers![
  "assertClassBrand",
  "checkInRHS",
  "checkPrivateRedeclaration",
  "classPrivateFieldGet2",
  "classPrivateFieldInitSpec",
  "classPrivateFieldSet2",
  "classPrivateMethodInitSpec",
  "decorateElement",
  "decoratorKey",
  "decoratorMetadata",
  "decoratorStart",
  "defineProperty",
  "get",
  "getPrototypeOf",
  "readOnlyError",
  "runInitializers",
  "set",
  "setClassName",
  "setFunctionName",
  "superPropBase",
  "superPropGet",
  "superPropSet",
  "toPrimitive",
  "toPropertyKey",
  "toSetter",
  "typeof",
  "writeOnlyError",
];

/// Removes the helper imports from `program`, returning the local name and
/// the helper of each. Fails with the name of a helper that is not vendored.
pub fn take_imports(
  program: &mut Program,
) -> Result<Vec<(String, &'static str)>, String> {
  let mut imports = Vec::new();
  let mut unknown = None;
  program.body.retain(|statement| {
    let Some((source, local)) = helper_import(statement) else {
      return true;
    };
    let Some(name) = source
      .strip_prefix(MODULE)
      .and_then(|s| s.strip_prefix("/helpers/"))
    else {
      return true;
    };
    match (HELPERS.iter().find(|(helper, _)| *helper == name), local) {
      (Some((helper, _)), Some(local)) => imports.push((local, *helper)),
      _ => unknown = Some(name.to_string()),
    }
    false
  });
  match unknown {
    Some(name) => Err(name),
    None => Ok(imports),
  }
}

/// The module and local name of `import local from "source"`, or of
/// `var local = require("source")`, which the transformer emits instead in a
/// CommonJS (`.cts`) module.
fn helper_import<'a>(
  statement: &Statement<'a>,
) -> Option<(&'a str, Option<String>)> {
  match statement {
    Statement::ImportDeclaration(import) => {
      let local = import.specifiers.iter().flatten().find_map(|s| match s {
        ImportDeclarationSpecifier::ImportDefaultSpecifier(s) => {
          Some(s.local.name.to_string())
        }
        _ => None,
      });
      Some((import.source.value.as_str()?, local))
    }
    Statement::VariableDeclaration(declaration) => {
      let declarator = declaration.declarations.first()?;
      let Some(Expression::CallExpression(call)) = &declarator.init else {
        return None;
      };
      let Some(Argument::StringLiteral(source)) = call.arguments.first() else {
        return None;
      };
      let local = declarator.id.get_identifier_name();
      Some((source.value.as_str()?, local.map(|name| name.to_string())))
    }
    _ => None,
  }
}

/// The dependency of an `import x from "./y.js";` line of a helper.
fn parse_import(line: &str) -> Option<(&str, &str)> {
  let (local, path) = line.strip_prefix("import ")?.split_once(" from \"./")?;
  Some((local, path.strip_suffix(".js\";")?))
}

/// Adds `name` and, before it, what it imports to `order`.
fn visit(
  name: &str,
  order: &mut Vec<(&'static str, &'static str)>,
) -> Result<(), String> {
  if order.iter().any(|(n, _)| *n == name) {
    return Ok(());
  }
  let &(name, source) = HELPERS
    .iter()
    .find(|(n, _)| *n == name)
    .ok_or_else(|| name.to_string())?;
  for (_, dependency) in source.lines().filter_map(parse_import) {
    visit(dependency, order)?;
  }
  order.push((name, source));
  Ok(())
}

/// Appends to `code` the helpers `imports` names, under their local names.
/// `text` is the original source, whose names the added one must not take.
pub fn append(
  code: &mut String,
  text: &str,
  imports: &[(String, &'static str)],
) -> Result<(), String> {
  if imports.is_empty() {
    return Ok(());
  }
  let mut order = Vec::new();
  for (_, helper) in imports {
    visit(helper, &mut order)?;
  }
  let mut runtime = String::from("__deHelpers");
  while text.contains(&runtime) || code.contains(&runtime) {
    runtime.push('_');
  }
  if !code.ends_with('\n') {
    code.push('\n');
  }
  // Writing to a String cannot fail.
  for (local, helper) in imports {
    let _ = writeln!(
      code,
      "function {local}() {{ return {runtime}().{helper}.apply(this, arguments); }}"
    );
  }
  let _ = writeln!(
    code,
    "function {runtime}() {{\nreturn {runtime}.cache ||= (function () {{"
  );
  for (name, source) in &order {
    let _ = writeln!(code, "var h_{name} = (function () {{");
    let mut result = None;
    for line in source.lines() {
      if let Some((local, dependency)) = parse_import(line) {
        let _ = writeln!(code, "var {local} = h_{dependency};");
      } else if let Some((before, export)) = line.split_once("export {") {
        result = export.split_whitespace().next();
        let _ = writeln!(code, "{before}");
      } else {
        let _ = writeln!(code, "{line}");
      }
    }
    let result = result.ok_or_else(|| name.to_string())?;
    let _ = writeln!(code, "return {result};\n}})();");
  }
  let exports: Vec<String> = imports
    .iter()
    .map(|(_, helper)| format!("{helper}: h_{helper}"))
    .collect();
  let _ = writeln!(code, "return {{ {} }};\n}})();\n}}", exports.join(", "));
  Ok(())
}
