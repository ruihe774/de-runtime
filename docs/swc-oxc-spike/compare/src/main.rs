use std::time::Instant;

fn swc_transpile(name: &str, src: &str, mt: deno_ast::MediaType) -> Result<String, String> {
  swc_transpile_opts(name, src, mt, false)
}
fn swc_transpile_opts(name: &str, src: &str, mt: deno_ast::MediaType, automatic: bool) -> Result<String, String> {
  let parsed = deno_ast::parse_module(deno_ast::ParseParams {
    specifier: deno_ast::ModuleSpecifier::parse(&format!("file:///{name}")).unwrap(),
    text: src.into(),
    media_type: mt,
    capture_tokens: false,
    scope_analysis: false,
    maybe_syntax: None,
  })
  .map_err(|e| e.to_string())?;
  let mut opts = deno_ast::TranspileOptions {
    decorators: deno_ast::DecoratorsTranspileOption::Ecma,
    ..Default::default()
  };
  if automatic {
    opts.jsx = Some(deno_ast::JsxRuntime::Automatic(deno_ast::JsxAutomaticOptions {
      development: false,
      import_source: Some("react".to_string()),
    }));
  }
  let out = parsed
    .transpile(&opts, &Default::default(), &deno_ast::EmitOptions {
      source_map: deno_ast::SourceMapOption::Separate,
      ..Default::default()
    })
    .map_err(|e| e.to_string())?
    .into_source();
  let sm = out.source_map.as_ref().map(|s| s.len()).unwrap_or(0);
  Ok(format!("{}\n//[sourcemap-bytes:{}]", out.text, sm))
}

fn oxc_transpile(name: &str, src: &str, automatic: bool, legacy_decorators: bool) -> Result<String, String> {
  oxc_transpile_mode(name, src, automatic, legacy_decorators)
}
fn oxc_transpile_mode(name: &str, src: &str, automatic: bool, legacy_decorators: bool) -> Result<String, String> {
  use oxc_allocator::Allocator;
  use oxc_codegen::{Codegen, CodegenOptions};
  use oxc_parser::Parser;
  use oxc_semantic::SemanticBuilder;
  use oxc_span::SourceType;
  use oxc_transformer::{TransformOptions, Transformer};
  let allocator = Allocator::default();
  let st = SourceType::from_path(name).map_err(|e| format!("{e:?}"))?;
  let ret = Parser::new(&allocator, src, st).parse();
  if !ret.diagnostics.is_empty() {
    return Err(format!("parse: {:?}", ret.diagnostics.iter().map(|d| d.to_string()).collect::<Vec<_>>()));
  }
  let mut program = ret.program;
  let sem = SemanticBuilder::new().with_enum_eval(true).build(&program);
  if !sem.diagnostics.is_empty() {
    return Err(format!("semantic: {:?}", sem.diagnostics.iter().map(|d| d.to_string()).collect::<Vec<_>>()));
  }
  let scoping = sem.semantic.into_scoping();
  let mut opts = TransformOptions::default();
  opts.jsx.runtime = if automatic { oxc_transformer::JsxRuntime::Automatic } else { oxc_transformer::JsxRuntime::Classic };
  opts.jsx.development = false;
  if automatic { opts.jsx.import_source = Some("react".to_string()); }
  opts.decorator.legacy = legacy_decorators;
  let path = std::path::Path::new(name);
  let tret = Transformer::new(&allocator, path, &opts).build_with_scoping(scoping, &mut program);
  if !tret.diagnostics.is_empty() {
    return Err(format!("transform: {:?}", tret.diagnostics.iter().map(|d| d.to_string()).collect::<Vec<_>>()));
  }
  let cret = Codegen::new()
    .with_options(CodegenOptions { source_map_path: Some(path.to_path_buf()), ..Default::default() })
    .build(&program);
  let sm = cret.map.as_ref().map(|m| m.to_json_string().len()).unwrap_or(0);
  Ok(format!("{}\n//[sourcemap-bytes:{}]", cret.code, sm))
}

fn reparse_ok(code: &str) -> bool {
  use oxc_allocator::Allocator;
  use oxc_parser::Parser;
  use oxc_span::SourceType;
  let alloc = Allocator::default();
  let code = code.split("\n//[sourcemap-bytes:").next().unwrap();
  Parser::new(&alloc, code, SourceType::mjs()).parse().diagnostics.is_empty()
}

/// dynamic-import finder equivalents
fn swc_dynamic_imports(name: &str, src: &str) -> Vec<String> {
  use deno_ast::swc::ast;
  use deno_ast::swc::ecma_visit::{Visit, VisitWith};
  #[derive(Default)]
  struct F { specs: Vec<String> }
  impl Visit for F {
    fn visit_call_expr(&mut self, n: &ast::CallExpr) {
      n.visit_children_with(self);
      if matches!(n.callee, ast::Callee::Import(_)) {
        if let Some(a) = n.args.first() {
          if let ast::Expr::Lit(ast::Lit::Str(s)) = &*a.expr {
            self.specs.push(s.value.to_atom_lossy().into_owned().to_string());
          }
        }
      }
    }
  }
  let parsed = deno_ast::parse_module(deno_ast::ParseParams {
    specifier: deno_ast::ModuleSpecifier::parse(&format!("file:///{name}")).unwrap(),
    text: src.into(), media_type: deno_ast::MediaType::TypeScript,
    capture_tokens: false, scope_analysis: false, maybe_syntax: None,
  }).unwrap();
  let mut f = F::default();
  parsed.program().visit_with(&mut f);
  f.specs
}
fn oxc_dynamic_imports(src: &str) -> Vec<String> {
  use oxc_allocator::Allocator;
  use oxc_ast::ast::*;
  use oxc_ast_visit::{Visit, walk};
  use oxc_parser::Parser;
  use oxc_span::SourceType;
  #[derive(Default)]
  struct F { specs: Vec<String> }
  impl<'a> Visit<'a> for F {
    fn visit_import_expression(&mut self, n: &ImportExpression<'a>) {
      if let Expression::StringLiteral(s) = &n.source { self.specs.push(s.value.as_str().unwrap_or("").to_string()); }
      walk::walk_import_expression(self, n);
    }
  }
  let alloc = Allocator::default();
  let ret = Parser::new(&alloc, src, SourceType::ts()).parse();
  let mut f = F::default();
  f.visit_program(&ret.program);
  f.specs
}

fn check(case: &str, cond: bool, detail: &str) {
  println!("  [{}] {} {}", if cond { "PASS" } else { "FAIL" }, case, detail);
}

fn main() {
  let mode = std::env::args().nth(1).unwrap_or_default();
  if mode == "bench" { bench(); return; }
  if mode == "dump" {
    // Writes out_{swc,oxc}*.js in the current directory; run them with
    // `de-runtime run` / `node` to compare, as in docs/swc-oxc-spike.md.
    let smoke = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/smoke/decorators.ts");
    let src = std::fs::read_to_string(smoke).unwrap();
    std::fs::write("out_swc.js", swc_transpile("decorators.ts", &src, deno_ast::MediaType::TypeScript).unwrap()).unwrap();
    std::fs::write("out_oxc.js", oxc_transpile("decorators.ts", &src, false, false).unwrap()).unwrap();
    let src2 = "import fs = require('fs');\nexport const p = typeof fs;";
    std::fs::write("out_swc_ie.js", swc_transpile("x.ts", src2, deno_ast::MediaType::TypeScript).unwrap()).unwrap();
    std::fs::write("out_oxc_ie.js", oxc_transpile("x.ts", src2, false, false).unwrap()).unwrap();
    let src3 = "const x = 1;\nexport = x;";
    std::fs::write("out_swc_ee.cts.js", swc_transpile("x.cts", src3, deno_ast::MediaType::Cts).unwrap()).unwrap();
    std::fs::write("out_oxc_ee.cts.js", oxc_transpile("x.cts", src3, false, false).unwrap()).unwrap();
    println!("dumped");
    return;
  }
  if mode == "dyn" {
    let src = r#"async function f(){ await import("./a.ts"); await import(`./b.ts`); await import(x); }"#;
    println!("swc: {:?}", swc_dynamic_imports("m.ts", src));
    println!("oxc: {:?}", oxc_dynamic_imports(src));
    return;
  }

  let cases: &[(&str, &str, deno_ast::MediaType, &str)] = &[
    ("types+elision", "import type { T } from './t';\nimport { used, type U } from './u';\nimport './side';\ninterface I { x: number }\nconst v: number = used as number;\nexport const out = v satisfies number;\ntype A = I & U;", deno_ast::MediaType::TypeScript, "used"),
    ("enum+namespace", "enum E { A = 1, B = 'x' }\nnamespace N { export const y = E.A; }\nexport const z = N.y;", deno_ast::MediaType::TypeScript, "E"),
    ("param-props+declare", "class C { constructor(private readonly x: number, public y = 1) {} get v() { return this.x; } }\nexport const c = new C(3);", deno_ast::MediaType::TypeScript, "this.x"),
    ("standard-decorator", "function dec(value: any, ctx: any) { return class extends value { extra = 1; }; }\n@dec class Foo { bar() { return 42; } }\nexport const f = new Foo();", deno_ast::MediaType::TypeScript, "Foo"),
    ("legacy-decorator", "function log(t: any, k: string) {}\nclass S { @log method() { return 1; } }\nexport const s = new S();", deno_ast::MediaType::TypeScript, "log"),
    ("jsx-classic", "export const el = <div className=\"a\">{1 + 1}</div>;", deno_ast::MediaType::Tsx, "React.createElement"),
    ("cts-export-eq", "const x = 1;\nexport = x;", deno_ast::MediaType::Cts, "x"),
    ("import-equals", "import fs = require('fs');\nexport const p = typeof fs;", deno_ast::MediaType::TypeScript, "fs"),
  ];
  for (name, src, mt, marker) in cases {
    println!("CASE {name}");
    let (file, _ext) = match mt {
      deno_ast::MediaType::Tsx => ("x.tsx", ()), deno_ast::MediaType::Cts => ("x.cts", ()),
      _ => ("x.ts", ()),
    };
    match swc_transpile(file, src, *mt) {
      Ok(out) => { println!("  swc ok reparse={} marker[{}]={}", reparse_ok(&out), marker, out.contains(marker)); if *name=="jsx-classic"||*name=="standard-decorator"||*name=="legacy-decorator"||*name=="enum+namespace" { println!("---swc---\n{}", out.lines().take(25).collect::<Vec<_>>().join("\n")); } }
      Err(e) => println!("  swc ERR {e}"),
    }
    // legacy decorator case: oxc needs legacy mode; deno_ast here uses Ecma mode for all
    let legacy = *name == "legacy-decorator";
    match oxc_transpile(file, src, false, legacy) {
      Ok(out) => { println!("  oxc ok reparse={} marker[{}]={}", reparse_ok(&out), marker, out.contains(marker)); if *name=="jsx-classic"||*name=="standard-decorator"||*name=="legacy-decorator"||*name=="enum+namespace" { println!("---oxc---\n{}", out.lines().take(25).collect::<Vec<_>>().join("\n")); } }
      Err(e) => println!("  oxc ERR {e}"),
    }
  }
  // JSX automatic comparison
  println!("CASE jsx-automatic");
  let src = "export const el = <div>{1}</div>;";
  println!("  swc-auto: {:?}", swc_transpile_opts("x.tsx", src, deno_ast::MediaType::Tsx, true).map(|o| o.lines().take(6).collect::<Vec<_>>().join("\n")));
  println!("  oxc-auto: {:?}", oxc_transpile("x.tsx", src, true, false).map(|o| o.lines().take(6).collect::<Vec<_>>().join("\n")));
}

fn bench() {
  // synthetic large TS: ~2000 units with types, enums, JSX-free, decorators-free
  let mut src = String::new();
  for i in 0..2000 {
    src.push_str(&format!("export interface I{i} {{ a: number; b: string }}\nexport enum E{i} {{ A = {i}, B = 'x{i}' }}\nexport class C{i} {{ constructor(private v: I{i}) {{}} m(x: number): number {{ return x + this.v.a; }} }}\nexport const f{i} = (x: E{i}): number => x as number;\n"));
  }
  println!("input bytes={}", src.len());
  for (label, iters) in [("swc", 20), ("oxc", 20)] {
    let t = Instant::now();
    let mut total_out = 0usize;
    for _ in 0..iters {
      let out = if label == "swc" { swc_transpile("bench.ts", &src, deno_ast::MediaType::TypeScript) } else { oxc_transpile("bench.ts", &src, false, false) };
      total_out += out.unwrap().len();
    }
    let el = t.elapsed();
    println!("{label}: {} iters in {:?} ({:.2} ms/iter, {:.1} MB/s input, out={})", iters, el, el.as_secs_f64()*1000.0/iters as f64, src.len() as f64 * iters as f64 / el.as_secs_f64() / 1e6, total_out/iters);
    let _ = check;
  }
}
