// Copyright 2018-2026 the Deno authors. MIT license.

use super::*;

const SPEC: &str = "file:///project/main.ts";

fn ts(text: &str) -> Transpiled {
  transpile(SPEC, text, MediaType::TypeScript, &Options::default()).unwrap()
}

fn tsx(text: &str) -> String {
  transpile(
    "file:///project/app.tsx",
    text,
    MediaType::Tsx,
    &Options::default(),
  )
  .unwrap()
  .code
}

fn ecma(text: &str) -> Result<Transpiled, TranspileError> {
  let options = Options {
    decorators: Decorators::Ecma,
    ..Default::default()
  };
  transpile(SPEC, text, MediaType::TypeScript, &options)
}

/// The output must be plain JavaScript.
fn assert_js(code: &str) {
  dynamic_imports("file:///out.js", code, MediaType::JavaScript)
    .unwrap_or_else(|e| panic!("emitted code does not parse: {e}\n{code}"));
}

#[test]
fn strips_types() {
  let out = ts(
    "interface I { x: number }\n\
     type A = I | string;\n\
     function f<T>(x: T, y?: number): T { return x as T; }\n\
     declare const g: number;\n\
     abstract class B { abstract m(): void; p!: string; }\n\
     export const v = f<number>(1)! satisfies number;\n",
  );
  assert_js(&out.code);
  for gone in [
    "interface",
    "type A",
    "<T>",
    ": number",
    "declare",
    "abstract",
    "satisfies",
  ] {
    assert!(!out.code.contains(gone), "{gone:?} left in:\n{}", out.code);
  }
}

#[test]
fn elides_type_only_imports() {
  let out = ts(
    "import type { T } from './t.ts';\n\
     import { type U, used } from './u.ts';\n\
     import { onlyType } from './o.ts';\n\
     import './side.ts';\n\
     export type { T };\n\
     const x: T | U | onlyType = used;\n\
     export { x };\n",
  );
  assert_js(&out.code);
  assert!(!out.code.contains("./t.ts"), "{}", out.code);
  assert!(!out.code.contains("./o.ts"), "{}", out.code);
  assert!(out.code.contains("./u.ts"), "{}", out.code);
  assert!(out.code.contains("./side.ts"), "{}", out.code);
}

#[test]
fn lowers_enums_namespaces_and_parameter_properties() {
  let out = ts(
    "enum E { A = 1, B = 'b' }\n\
     namespace N { export const y = E.A; }\n\
     class C { constructor(private readonly x: number, public y = 1) {} }\n\
     export { N, C };\n",
  );
  assert_js(&out.code);
  assert!(out.code.contains("this.x = x"), "{}", out.code);
  assert!(!out.code.contains("enum "), "{}", out.code);
  assert!(!out.code.contains("namespace "), "{}", out.code);
}

#[test]
fn keeps_modern_syntax() {
  // No downlevelling: V8 runs all of this natively.
  let out = ts(
    "class K { #p = 1; static { } get p() { return this.#p; } }\n\
     export const v = null ?? new K().p;\n\
     export const w = v?.toString();\n",
  );
  assert!(out.code.contains("#p"), "{}", out.code);
  assert!(out.code.contains("??"), "{}", out.code);
  assert!(out.code.contains("?."), "{}", out.code);
  assert!(out.code.contains("static {"), "{}", out.code);
}

#[test]
fn declaration_files_emit_nothing() {
  let out = transpile(
    "file:///project/types.d.ts",
    "export interface I { x: number }\ndeclare const y: string;\n",
    MediaType::Dts,
    &Options::default(),
  )
  .unwrap();
  assert!(
    out.code.trim().is_empty() || out.code.trim() == "export {};",
    "{}",
    out.code
  );
}

#[test]
fn module_kinds() {
  for (spec, media_type) in [
    ("file:///a.mts", MediaType::Mts),
    ("file:///a.cts", MediaType::Cts),
  ] {
    let out = transpile(
      spec,
      "export const a: number = 1;\n",
      media_type,
      &Options::default(),
    )
    .unwrap();
    assert!(out.code.contains("const a = 1"), "{spec}: {}", out.code);
  }
}

#[test]
fn jsx_classic_by_default() {
  let code = tsx("export const el = <div className=\"a\">{1}<>x</></div>;\n");
  assert!(code.contains("React.createElement(\"div\""), "{code}");
  assert!(code.contains("React.Fragment"), "{code}");
  assert!(!code.contains("jsx-runtime"), "{code}");
}

#[test]
fn jsx_pragmas() {
  let code =
    tsx("/** @jsx h */\n/** @jsxFrag F */\nexport const el = <a><>x</></a>;\n");
  assert!(code.contains("h(\"a\""), "{code}");
  assert!(code.contains("h(F"), "{code}");
}

#[test]
fn jsx_import_source_implies_automatic() {
  let code =
    tsx("/** @jsxImportSource preact */\nexport const el = <div>{1}</div>;\n");
  assert!(code.contains("from \"preact/jsx-runtime\""), "{code}");
  assert!(!code.contains("require"), "{code}");
  assert!(!code.contains("createElement"), "{code}");

  // Without `import`/`export` the file is still an ES module.
  let code = tsx("/** @jsxImportSource preact */\nconsole.log(<div />);\n");
  assert!(code.contains("from \"preact/jsx-runtime\""), "{code}");
  assert!(!code.contains("require"), "{code}");

  let code = tsx(
    "/** @jsxImportSource preact @jsxRuntime classic */\nexport const el = <div />;\n",
  );
  assert!(code.contains("React.createElement"), "{code}");
}

#[test]
fn jsx_factory_pragmas_contradict_import_source() {
  for (pragma, message) in [
    (
      "@jsxFrag null",
      "pragmaFrag cannot be set when runtime is automatic",
    ),
    ("@jsx h", "pragma cannot be set when runtime is automatic"),
  ] {
    let error = transpile(
      "file:///app.tsx",
      &format!("/** @jsxImportSource preact */\n/** {pragma} */\n"),
      MediaType::Tsx,
      &Options::default(),
    )
    .unwrap_err()
    .to_string();
    assert_eq!(error, format!("{message} at file:///app.tsx:2:1"));
  }
  // With the classic runtime they are fine.
  tsx(
    "/** @jsxImportSource preact @jsxRuntime classic @jsxFrag F */\n<></>;\n",
  );
}

#[test]
fn indents_with_two_spaces() {
  let code = ts("function f() {\n\treturn 1;\n}\n").code;
  assert!(code.contains("\n  return 1;"), "{code:?}");
}

#[test]
fn finds_literal_dynamic_imports() {
  let text = "export async function f(x: string) {\n\
       await import('./a.ts');\n\
       await import(`./b.ts`);\n\
       await import(`./${x}.ts`);\n\
       await import(x);\n\
       return import(import.meta.resolve('./c.ts'));\n\
     }\n";
  let mut found = ts(text).dynamic_imports;
  found.sort();
  assert_eq!(found, ["./a.ts", "./b.ts"]);
  let mut found = dynamic_imports(
    "file:///m.js",
    "import('./a.js'); import(`./b.js`);",
    MediaType::JavaScript,
  )
  .unwrap();
  found.sort();
  assert_eq!(found, ["./a.js", "./b.js"]);
}

#[test]
fn rejects_ecma_decorators_with_position() {
  let cases = [
    ("@dec class A {}", 1, 1),
    ("class A {\n  @dec m() {}\n}", 2, 3),
    ("class A {\n  @dec x = 1;\n}", 2, 3),
    ("class A {\n  @dec accessor x = 1;\n}", 2, 3),
    ("class A {\n  @dec static s() {}\n}", 2, 3),
    ("class A {\n  constructor(@inject x: number) {}\n}", 2, 15),
    ("export const A = @dec class {};", 1, 18),
    ("export default @dec class {}", 1, 16),
  ];
  for (text, line, column) in cases {
    let error =
      ecma(&format!("declare const dec: any, inject: any;\n{text}\n"))
        .err()
        .unwrap_or_else(|| panic!("no error for {text:?}"))
        .to_string();
    let at = format!("{SPEC}:{}:{column}", line + 1);
    assert!(
      error.contains("TC39 decorators are not supported"),
      "{error}"
    );
    assert!(error.contains("oxc-project/oxc#9170"), "{error}");
    assert!(error.contains(&at), "{text:?}: expected {at} in {error}");
  }
  // The first one in the source is reported, whatever the traversal order.
  let error =
    ecma("declare const d: any;\n@d class A { @d m(@d x: number) {} }\n")
      .err()
      .unwrap()
      .to_string();
  assert!(error.contains(&format!("{SPEC}:2:1")), "{error}");
  // No decorators, no error; an `@` elsewhere is no decorator.
  ecma("export const s = '@dec'; /* @dec */ export class A {}\n").unwrap();
}

#[test]
fn rejects_ecma_auto_accessors_with_position() {
  for (text, line, column) in [
    ("class A {\n  accessor a = 3;\n}", 2, 3),
    ("class A {\n  static accessor x = 1;\n}", 2, 3),
    ("class A {\n  x = 1;\n  accessor #p = 2;\n}", 3, 3),
  ] {
    let error = ecma(text)
      .err()
      .unwrap_or_else(|| panic!("no error for {text:?}"))
      .to_string();
    assert!(
      error.starts_with("Auto-accessors (`accessor` fields"),
      "{error}"
    );
    assert!(
      error.contains(&format!("{SPEC}:{line}:{column}")),
      "{error}"
    );
  }
  // A decorated accessor is reported as a decorator.
  let error = ecma("declare const d: any;\nclass A { @d accessor z = 1 }\n")
    .err()
    .unwrap()
    .to_string();
  assert!(
    error.starts_with("TC39 decorators are not supported"),
    "{error}"
  );
  // `accessor` as a plain field name is fine.
  ecma("export class A { accessor = 1; accessor2() {} }\n").unwrap();
}

#[test]
fn preserve_leaves_decorators() {
  let out = ts("declare const dec: any;\n@dec export class A {}\n");
  assert!(out.code.contains("@dec"), "{}", out.code);
}

#[test]
fn parse_errors_name_the_position() {
  let error = transpile(
    SPEC,
    "const a = 1;\nconst = 2;\n",
    MediaType::TypeScript,
    &Options::default(),
  )
  .unwrap_err()
  .to_string();
  assert!(error.contains(&format!("{SPEC}:2:")), "{error}");
  assert!(error.contains("const = 2;"), "{error}");
}

#[test]
fn source_map_on_request() {
  let text = "type T = number;\nexport const a: T = 1;\n";
  assert!(ts(text).source_map.is_none());
  let out = transpile(
    SPEC,
    text,
    MediaType::TypeScript,
    &Options {
      source_map: true,
      ..Default::default()
    },
  )
  .unwrap();
  let map = out.source_map.unwrap();
  assert!(map.contains(&format!("\"sources\":[\"{SPEC}\"]")), "{map}");
  assert!(map.contains("\"mappings\":\""), "{map}");
  assert!(!out.code.contains("sourceMappingURL"), "{}", out.code);
}

#[test]
fn position_counts_characters() {
  assert_eq!(position("ab\ncdé f", 9), (2, 6, "cdé f"));
  assert_eq!(position("x\r\ny", 3), (2, 1, "y"));
  assert_eq!(position("x", 99), (1, 2, "x"));
}
