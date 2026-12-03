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
  assert!(code.contains("\"preact/jsx-runtime\""), "{code}");
  assert!(!code.contains("createElement"), "{code}");

  let code = tsx(
    "/** @jsxImportSource preact @jsxRuntime classic */\nexport const el = <div />;\n",
  );
  assert!(code.contains("React.createElement"), "{code}");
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
  // No decorators, no error; an `@` elsewhere is no decorator.
  ecma("export const s = '@dec'; /* @dec */ export class A {}\n").unwrap();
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

mod ext_script {
  use std::collections::HashSet;

  use super::*;

  const EXT: &str = "ext:deno_web/02_test.js";

  fn lower_with(
    kind: ExtKind,
    scripts: &[&str],
    text: &str,
  ) -> Result<Transpiled, TranspileError> {
    let script_specifiers: HashSet<String> =
      scripts.iter().map(|s| s.to_string()).collect();
    transpile_ext_script(
      EXT,
      text,
      &ExtScriptOptions {
        kind,
        script_specifiers: &script_specifiers,
        source_map: true,
      },
    )
  }

  fn script(text: &str) -> String {
    let out = lower_with(ExtKind::Script, &[], text).unwrap();
    assert_js(&out.code);
    assert!(
      out
        .code
        .lines()
        .find(|l| !l.starts_with("//"))
        .is_some_and(|l| l.starts_with("(function")),
      "{}",
      out.code
    );
    assert!(out.code.trim_end().ends_with("})();"), "{}", out.code);
    assert!(out.source_map.is_some());
    out.code
  }

  fn script_err(text: &str) -> String {
    lower_with(ExtKind::Script, &[], text)
      .unwrap_err()
      .to_string()
  }

  fn norm(code: &str) -> String {
    code.split_whitespace().collect::<Vec<_>>().join(" ")
  }

  #[test]
  fn lowers_imports() {
    let code = norm(&script(
      "import { core, primordials as p } from \"ext:core/mod.js\";\n\
       import { op_x } from \"ext:core/ops\";\n\
       import { a, b as c, type T } from \"ext:m/x.js\";\n\
       import * as ns from \"ext:m/y.js\";\n\
       import \"ext:m/z.js\";\n\
       import type { U } from \"ext:m/u.js\";\n\
       const x: T = a + c;\n",
    ));
    assert!(code.contains("const { core, primordials: p } = __bootstrap;"));
    assert!(code.contains("const { op_x } = __bootstrap.core.ops;"));
    assert!(
      code
        .contains("const { a, b: c } = __core.loadExtScript(\"ext:m/x.js\");")
    );
    assert!(code.contains("const ns = __core.loadExtScript(\"ext:m/y.js\");"));
    assert!(code.contains("__core.loadExtScript(\"ext:m/z.js\");"));
    assert!(!code.contains("ext:m/u.js"));
    assert!(code.contains("const x = a + c;"));
    assert!(code.contains("return { __proto__: null };"));
  }

  #[test]
  fn lowers_exports() {
    let code = norm(&script(
      "import * as other from \"ext:m/o.js\";\n\
       export function f() {}\n\
       export class C {}\n\
       export const x = 1, { y, z: [w] } = o;\n\
       const hidden = 1;\n\
       export type T = number;\n\
       export interface I {}\n\
       export { hidden as visible, type T };\n\
       export { q, r as s } from \"ext:m/q.js\";\n\
       export * from \"ext:m/all.js\";\n\
       export * as nsq from \"ext:m/nsq.js\";\n",
    ));
    for want in [
      "function f()",
      "class C",
      "const x = 1",
      "const __r0 = __core.loadExtScript(\"ext:m/q.js\");",
      "const __r1 = __core.loadExtScript(\"ext:m/all.js\");",
      "f, C, x, y, w",
      "visible: hidden",
      "q: __r0.q, s: __r0.r",
      "...__r1",
      "nsq: __r2",
    ] {
      assert!(code.contains(want), "missing {want:?} in {code}");
    }
    assert!(!code.contains("export "));
  }

  #[test]
  fn import_defer() {
    let code = norm(&script(
      "import defer * as lazy from \"ext:m/lazy.js\";\n\
       import type { Foo } from \"ext:m/lazy.js\";\n\
       export function f(): typeof lazy.Foo { return lazy.g({ lazy }); }\n",
    ));
    assert!(code.contains("let __d0;"));
    assert!(!code.contains("loadExtScript(\"ext:m/lazy.js\");"));
    let expr = "(__d0 ??= __core.loadExtScript(\"ext:m/lazy.js\"))";
    assert!(
      code.contains(&format!("{expr}.g({{ lazy: __d0 ??= ")),
      "{code}"
    );
  }

  #[test]
  fn rejects_unsupported_syntax() {
    assert!(script_err("export default 1;").contains("export default"));
    assert!(
      script_err("export { a as default };\nconst a = 1;")
        .contains("export default")
    );
    assert!(
      script_err("import d from \"ext:m/x.js\";").contains("default imports")
    );
    assert!(
      script_err("export const m = import(\"ext:m/x.js\");")
        .contains("dynamic import()")
    );
    assert!(script_err("export {};\nawait 1;").contains("top-level await"));
    assert!(
      script_err("export {};\nfor await (const _ of []) {}").contains("await")
    );
    // `await` in a function is the function's business.
    script("export async function f() { await 1; }");
  }

  #[test]
  fn rejects_reassigned_exported_bindings() {
    let message = script_err("export let x = 1;\nfunction set() { x = 2; }\n");
    assert!(message.contains("`x` is assigned"), "{message}");
    assert!(
      script_err("let y;\nconst f = () => { y = 1; };\nexport { y };")
        .contains("`y`")
    );
    // Assigned while the body runs (also in a static block), never assigned,
    // or not exported: fine.
    script("let y;\ny = 1;\nexport { y };");
    script("let z;\nclass C { static { z = 1; } }\nexport { z };");
    script("export let x = 1;\nexport var z;\n");
    script("let t = 1;\nt = 2;\nexport const u = t;\n");
  }

  #[test]
  fn wraps_for_lazy_loading() {
    let code = script(
      "// Copyright\n\nimport { core } from \"ext:core/mod.js\";\nexport const x = core;\n",
    );
    // What `wrap_lazy_ext_script` (deno_core) expects: the IIFE after the
    // comments.
    assert!(code.contains("\"use strict\""));
    assert!(code.is_ascii());
  }

  #[test]
  fn output_stays_ascii_with_non_ascii_literals() {
    let code = script("export const s = \"é\\u{1F600}\";\n");
    assert!(code.is_ascii(), "{code}");
  }

  #[test]
  fn source_without_modules_is_only_stripped() {
    let out = lower_with(
      ExtKind::Script,
      &[],
      "(function () { const x: number = 1; return { x }; })();",
    )
    .unwrap();
    assert!(!out.code.contains("number"));
    assert!(out.code.starts_with("(function"));
  }

  #[test]
  fn esm_lowers_script_imports_only() {
    let out = lower_with(
      ExtKind::Esm,
      &["ext:m/script.js"],
      "import { core } from \"ext:core/mod.js\";\n\
       import { a } from \"ext:m/script.js\";\n\
       import { b } from \"ext:m/module.js\";\n\
       import type { T } from \"ext:m/t.js\";\n\
       export const x: T = [core, a, b];\n",
    )
    .unwrap();
    let code = norm(&out.code);
    assert!(code.contains("import { core } from \"ext:core/mod.js\""));
    assert!(
      code.contains("import { core as __core } from \"ext:core/mod.js\"")
    );
    assert!(
      code.contains("const { a } = __core.loadExtScript(\"ext:m/script.js\")")
    );
    assert!(code.contains("import { b } from \"ext:m/module.js\""));
    assert!(code.contains("export const x ="));
    assert!(!code.contains("ext:m/t.js"));
  }

  #[test]
  fn verbatim_imports_keep_unused_ones() {
    let out = lower_with(
      ExtKind::Esm,
      &[],
      "import { b } from \"ext:m/module.js\";\nexport const x = 1;\n",
    )
    .unwrap();
    assert!(out.code.contains("ext:m/module.js"));
  }

  #[test]
  fn source_map_points_at_the_specifier() {
    let out = script_map("export const x = 1;\n");
    assert!(out.contains("ext:deno_web/02_test.js"), "{out}");
  }

  fn script_map(text: &str) -> String {
    lower_with(ExtKind::Script, &[], text)
      .unwrap()
      .source_map
      .unwrap()
  }
}
