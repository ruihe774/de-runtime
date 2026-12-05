# Verified recipes for the TypeScript 7.1 API

Every block below was executed against `typescript@7.1.1-rc` with Node 22 by `scripts/verify-recipes.mjs` and asserts its own
results (`node:assert`). They use an in-memory file system so they are self-contained. To run against a real project, drop the
`fileSystem` option and use real absolute paths: `new API({ cwd: root })` + `api.createSnapshot({ openProjects: [root + "/tsconfig.json"] })`
(recipe 12).

Contents: 1 diagnostics · 2 exports with signatures · 3 hover info · 4 rename via text edits · 5 import resolution ·
6 incremental updates · 7 build code with the factory · 8 transform and print · 9 describe a type · 10 assignability ·
11 async flavor and batching · 12 real-disk project · 13 unused exports · 14 parse without a project ·
15 programs without a tsconfig, emit and transpile · 16 sync batching with `.gen`.

## 1. Diagnostics for a project

```js
// recipe: diagnostics
import assert from "node:assert";
import { API, DiagnosticCategory, formatDiagnostics } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })],
      ["/p/src/a.ts", 'export const n: number = "x";\nlet = ;\n'],
    ]),
  });
  const project = snapshot.getConfiguredProject("/p/tsconfig.json");
  if (!project) throw new Error("project not loaded");          // a missing tsconfig gives undefined, not an exception
  const { program } = project;
  const all = [
    ...program.getConfigFileParsingDiagnostics(),
    ...program.getProgramDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ];
  for (const d of all) {
    // startPosition is 0-based { line, character }; text is already a flat string
    const lc = d.startPosition;
    console.log(`${d.fileName ?? "<global>"}:${lc ? lc.line + 1 : 0}:${lc ? lc.character + 1 : 0} ${DiagnosticCategory[d.category]} TS${d.code}: ${d.text}`);
  }
  // tsc-style output; the Program (or API) is the FormatDiagnosticsHost:
  console.log(formatDiagnostics(all, program));
  assert.ok(all.some((d) => d.code === 2322) && all.some((d) => d.code === 1109));
} finally {
  api.close();
}
```

`getSemanticDiagnostics` forces type checking; skip it if you only need syntax. One file: `program.getSemanticDiagnostics("/p/src/a.ts")`
(also accepts an array). `formatDiagnosticsWithColorAndContext(diags, host)` gives the pretty `tsc` format.

## 2. List exported functions with their signatures

```js
// recipe: exports
import assert from "node:assert";
import { API, SymbolFlags } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", "{}"],
      ["/p/src/lib.ts", `
        /** Add two numbers. */
        export function add(a: number, b = 1): number { return a + b }
        export const twice = <T>(x: T): [T, T] => [x, x];
        export class Box<T> { value!: T; get(): T { return this.value } }
        export interface Opts { verbose?: boolean }
      `],
    ]),
  });
  const { checker } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const moduleSymbol = checker.getSymbolOfSourceFile("/p/src/lib.ts");   // undefined for a non-module script
  const seen = [];
  for (const sym of checker.getExportsOfModule(moduleSymbol)) {
    const isType = sym.flags & (SymbolFlags.Interface | SymbolFlags.Class);
    const type = isType ? checker.getDeclaredTypeOfSymbol(sym) : checker.getTypeOfSymbol(sym);
    console.log(sym.name, "::", checker.typeToString(type), "|", JSON.stringify(checker.getDocumentationCommentOfSymbol(sym)));
    for (const sig of type.getCallSignatures()) {                       // Type methods work without the checker
      const params = sig.getParameters().map((p) => `${p.name}: ${checker.typeToString(checker.getTypeOfSymbol(p))}`);
      console.log("   (", params.join(", "), ") =>", checker.typeToString(sig.getReturnType()));
      console.log("   as text:", checker.signatureToString(sig));
    }
    seen.push(sym.name);
  }
  assert.deepStrictEqual(seen.sort(), ["Box", "Opts", "add", "twice"]);
} finally {
  api.close();
}
```

## 3. Hover information at a position (type + docs + declaration site)

```js
// recipe: hover
import assert from "node:assert";
import { API } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const text = '/** Greets. @param who the name */\nexport function greet(who: string) { return "hi " + who }\nconst msg = greet("bob");\n';
const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", "{}"], ["/p/m.ts", text]]),
  });
  const { checker } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const pos = text.lastIndexOf("greet");                                // the call site
  const symbol = checker.getSymbolAtPosition("/p/m.ts", pos);
  const type = checker.getTypeAtPosition("/p/m.ts", pos);
  console.log("symbol:", symbol.name, "type:", checker.typeToString(type));
  console.log("docs:", checker.getDocumentationCommentOfSymbol(symbol), JSON.stringify(checker.getJsDocTagsOfSymbol(symbol)));
  const decl = symbol.valueDeclaration.resolve();                      // NodeHandle -> Node
  const sf = decl.getSourceFile();
  const lc = sf.getLineAndCharacterOfPosition(decl.name.getStart());   // 0-based
  console.log("declared at", sf.fileName, `${lc.line + 1}:${lc.character + 1}`);
  assert.strictEqual(checker.typeToString(type), "(who: string) => string");
  assert.strictEqual(lc.line, 1);
} finally {
  api.close();
}
```

## 4. Rename a symbol by computing text edits

Nodes are read-only, so source edits are string splices driven by `getStart()`/`end`. Use
`project.languageService.getReferencedSymbolsForNode` for references across files; `checker.getReferencesToSymbolInFile`
only sees references in one file that bind to that exact symbol (it misses `import` aliases elsewhere).

```js
// recipe: rename
import assert from "node:assert";
import { API } from "typescript/sync";
import { isShorthandPropertyAssignment, isImportSpecifier } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const files = {
  "/p/tsconfig.json": JSON.stringify({ compilerOptions: { module: "nodenext" } }),
  "/p/math.ts": "export const total = 1;\nconsole.log(total + total);\nconst o = { total };\n",
  "/p/main.ts": 'import { total } from "./math.js";\nexport const twice = total * 2;\n',
};
const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({ openProjects: ["/p/tsconfig.json"], fileSystem: createFileSystemWithLib(Object.entries(files)) });
  const { program, languageService } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const math = program.getSourceFile("/p/math.ts");
  const nameNode = math.statements[0].declarationList.declarations[0].name;
  const groups = languageService.getReferencedSymbolsForNode(nameNode, nameNode.getStart());
  const edits = new Map();                                                // file -> edits
  for (const group of groups) {
    for (const handle of group.references) {
      const node = handle.resolve();
      // `{ total }` must become `{ total: sum }`; `import { total }` becomes `import { total as sum }` would also work,
      // here we rename the import too because the declaration itself is renamed.
      const replacement = isShorthandPropertyAssignment(node.parent) ? "total: sum" : "sum";
      const file = node.getSourceFile();
      if (!edits.has(file.fileName)) edits.set(file.fileName, { text: file.text, list: [] });
      edits.get(file.fileName).list.push({ start: node.getStart(), end: node.end, replacement });
    }
  }
  const out = {};
  for (const [fileName, { text, list }] of edits) {
    let s = text;
    const unique = [...new Map(list.map((e) => [e.start, e])).values()];  // a definition may be listed in several groups
    for (const e of unique.sort((a, b) => b.start - a.start)) s = s.slice(0, e.start) + e.replacement + s.slice(e.end);
    out[fileName] = s;
    console.log("---", fileName, "\n" + s);
  }
  assert.strictEqual(out["/p/math.ts"], "export const sum = 1;\nconsole.log(sum + sum);\nconst o = { total: sum };\n");
  assert.strictEqual(out["/p/main.ts"], 'import { sum } from "./math.js";\nexport const twice = sum * 2;\n');
} finally {
  api.close();
}
```

Then write the files yourself and take a new snapshot (recipe 6) to see the new state.

## 5. Resolve what each import points to

```js
// recipe: imports
import assert from "node:assert";
import { API, SymbolFlags } from "typescript/sync";
import { isImportDeclaration, isNamedImports } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", JSON.stringify({ compilerOptions: { module: "nodenext" } })],
      ["/p/src/util.ts", "export const helper = 1; export type Cfg = {};"],
      ["/p/src/reexport.ts", 'export { helper as h, type Cfg } from "./util.js";'],
      ["/p/src/main.ts", 'import { h, type Cfg } from "./reexport.js";\nimport { nope } from "./util.js";\nexport const x = h;'],
    ]),
  });
  const { checker, program } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const file = program.getSourceFile("/p/src/main.ts");
  const results = {};
  for (const stmt of file.statements) {
    if (!isImportDeclaration(stmt) || !stmt.importClause?.namedBindings || !isNamedImports(stmt.importClause.namedBindings)) continue;
    for (const spec of stmt.importClause.namedBindings.elements) {
      const alias = checker.getSymbolAtLocation(spec.name);
      // getAliasedSymbol / getImmediateAliasedSymbol THROW (server panic) on non-alias symbols: always check the flag.
      if (!alias || !(alias.flags & SymbolFlags.Alias)) continue;
      const target = checker.getAliasedSymbol(alias);                   // follows the whole re-export chain
      results[spec.name.text] = checker.isUnknownSymbol(target) ? "UNRESOLVED" : target.declarations.map((d) => d.path).join(", ");
    }
  }
  console.log(results);
  // Where does the module specifier resolve? (no checker needed)
  const resolved = program.getResolvedModuleFromModuleSpecifier(file.statements[0].moduleSpecifier, "/p/src/main.ts");
  console.log("module ./reexport.js ->", resolved?.resolvedFileName);
  assert.deepStrictEqual(results, { h: "/p/src/util.ts", Cfg: "/p/src/util.ts", nope: "UNRESOLVED" });
  assert.strictEqual(resolved.resolvedFileName, "/p/src/reexport.ts");
} finally {
  api.close();
}
```

`NodeHandle.path` is a canonical `PathKey` (lower-cased on case-insensitive file systems). For display use
`handle.resolve().getSourceFile().fileName`. `sourceFile.imports` lists the module specifier nodes of the file.

## 6. Incremental updates: derive a new snapshot after an edit

`snapshot.update()` returns a new snapshot; the old one keeps answering from the old state. **Projects whose files changed are only
marked `dirty`: their `program` is the stale one unless you pass `ensurePrograms`** (`true` for all, or a list of project/program ids).

```js
// recipe: incremental
import assert from "node:assert";
import { API } from "typescript/sync";
import { createFileSystemWithLib, createFileSystemLayer } from "typescript/fs";

const api = new API({ cwd: "/p" });
const errors = (snapshot) => snapshot.getConfiguredProject("/p/tsconfig.json").program.getSemanticDiagnostics().length;
try {
  const s1 = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })],
      ["/p/a.ts", "export const a: number = 1;"],
    ]),
  });
  // A layer overrides some files and falls back to the base snapshot's file system for everything else.
  const lazy = s1.update({ fileSystem: createFileSystemLayer([["/p/a.ts", 'export const a: number = "oops";']]) });
  const lazyProject = lazy.getConfiguredProject("/p/tsconfig.json");
  console.log("without ensurePrograms: dirty =", lazyProject.dirty, "errors =", errors(lazy));            // true, 0 (stale!)
  const s2 = s1.update({
    fileSystem: createFileSystemLayer([["/p/a.ts", 'export const a: number = "oops";']]),
    ensurePrograms: true,
  });
  console.log("with ensurePrograms:", errors(s2), "| old snapshot unchanged:", errors(s1));               // 1 | 0
  const s3 = s2.update({
    fileSystem: createFileSystemLayer([["/p/b.ts", "export const b = 1;"]]),
    // a layer's new files are picked up by include globs on their own; on the real disk, report them with
    // fileNotifications: { created: [...] } (verified: without it a new disk file is not seen)
    ensurePrograms: true,
  });
  console.log("b.ts in program:", s3.getConfiguredProject("/p/tsconfig.json").program.getSourceFile("/p/b.ts") !== undefined);
  assert.strictEqual(lazyProject.dirty, true);
  assert.strictEqual(errors(lazy), 0);
  assert.strictEqual(errors(s2), 1);
  assert.strictEqual(errors(s1), 0);
  assert.ok(s3.getConfiguredProject("/p/tsconfig.json").program.getSourceFile("/p/b.ts"));
  lazy.dispose(); s1.dispose(); s2.dispose();                         // free server memory for snapshots you are done with
} finally {
  api.close();
}
```

On the real disk nothing is watched: after writing a file, pass it in
`fileNotifications: { changed: [...], created: [...], deleted: [...] }` (or `{ invalidateAll: true }`) **and** `ensurePrograms`.
Without the notification the cached contents are reused (verified: stale text even with `ensurePrograms: true`).

## 7. Build code with the factory and print it

```js
// recipe: factory
import assert from "node:assert";
import { API } from "typescript/sync";
import { SyntaxKind, NodeFlags, TokenFlags, factory as f } from "typescript/ast";

const api = new API();                                        // printing needs no project or snapshot
try {
  const { printer } = api;
  // console.log("hi");
  const call = f.createCallExpression(
    f.createPropertyAccessExpression(f.createIdentifier("console"), undefined, f.createIdentifier("log"), NodeFlags.None),
    undefined,                                   // questionDotToken
    undefined,                                   // typeArguments
    [f.createStringLiteral("hi", TokenFlags.None)],
    NodeFlags.None,
  );
  const out1 = printer.printNode(f.createExpressionStatement(call));

  // const n: number = 1;  (NodeFlags.Const goes on the declaration LIST)
  const out2 = printer.printNode(f.createVariableStatement(undefined, f.createVariableDeclarationList([
    f.createVariableDeclaration(f.createIdentifier("n"), undefined, f.createKeywordTypeNode(SyntaxKind.NumberKeyword),
      f.createNumericLiteral("1", TokenFlags.None)),
  ], NodeFlags.Const)));

  // export type Id = "a" | "b";
  const out3 = printer.printNode(f.createTypeAliasDeclaration(
    [f.createToken(SyntaxKind.ExportKeyword)], f.createIdentifier("Id"), undefined,
    f.createUnionTypeNode([
      f.createLiteralTypeNode(f.createStringLiteral("a", TokenFlags.None)),
      f.createLiteralTypeNode(f.createStringLiteral("b", TokenFlags.None)),
    ])));

  // interface Opts { tags?: string[]; }
  const out4 = printer.printNode(f.createInterfaceDeclaration(undefined, f.createIdentifier("Opts"), undefined, undefined, [
    f.createPropertySignatureDeclaration(undefined, f.createIdentifier("tags"), f.createToken(SyntaxKind.QuestionToken),
      f.createArrayTypeNode(f.createKeywordTypeNode(SyntaxKind.StringKeyword)), undefined),
  ]));
  console.log([out1, out2, out3, out4].join("\n"));
  assert.strictEqual(out1, 'console.log("hi");');
  assert.strictEqual(out2, "const n: number = 1;");
  assert.strictEqual(out3, 'export type Id = "a" | "b";');
  assert.match(out4, /^interface Opts \{\s+tags\?: string\[\];\s+\}$/);
} finally {
  api.close();
}
```

Rules of thumb: arguments are positional and exhaustive; absent optional children are `undefined`; tokens (`?`, `...`, `=>`, modifiers)
are `createToken(SyntaxKind.X)`; there is no `createTrue()`/`createThis()` (use `createToken(SyntaxKind.TrueKeyword)`); string/number
literals need a `TokenFlags` argument; `createCallExpression`/`createPropertyAccessExpression` take a trailing `NodeFlags`. Read the exact
parameter list from `ast-factory-and-guards-index.md` before calling an unfamiliar `create*` (e.g.
`createBinaryExpression(modifiers, left, type, operatorToken, right)`, `createModuleDeclaration(modifiers, keyword, name, attributes?, body?)`).

## 8. Transform parsed nodes and print the result

```js
// recipe: transform
import assert from "node:assert";
import { API } from "typescript/sync";
import { isIdentifier, visitEachChild, factory } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const text = "// header\nexport function add(a: number, b: number): number { return a + b } // trailing\nadd(1, 2);\n";
const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", "{}"], ["/p/m.ts", text]]),
  });
  const sf = snapshot.getConfiguredProject("/p/tsconfig.json").program.getSourceFile("/p/m.ts");
  // A Visitor is (node) => Node | undefined. Returning undefined for an element of a NodeArray removes it.
  const visitor = (n) => (isIdentifier(n) && n.text === "add" ? factory.createIdentifier("sum") : visitEachChild(n, visitor));
  const out = api.printer.printFile(visitEachChild(sf, visitor));   // printFile keeps the file's comments
  console.log(out);
  assert.strictEqual(out, "// header\nexport function sum(a: number, b: number): number { return a + b; } // trailing\nsum(1, 2);\n");
} finally {
  api.close();
}
```

The printer reformats (`return a + b;` gained a semicolon), and comments *inside* a replaced node are lost (`foo(/* a */ old)` prints
`foo(neu)`). For codemods that must preserve formatting, use text edits (recipe 4). To attach comments to synthesized nodes use
`api.printer.createEmitContext()` (`addSyntheticLeadingComment`, `setEmitFlags`, ...) and pass `{ emitContext }` to `printNode`/`printFile`.
`getSynthesizedDeepClone(node)` copies a remote subtree into plain nodes.

## 9. Describe a type structurally

```js
// recipe: describe-type
import assert from "node:assert";
import { API, TypeFlags, ObjectFlags, SymbolFlags } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const text = "type U = { a: string; b?: number[] } | null;\nexport declare const v: U;\nexport declare const f: (x: number) => Promise<string>;\n";
const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })], ["/p/m.ts", text]]),
  });
  const { checker } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const lines = [];
  const describe = (type, depth = 0) => {
    const pad = "  ".repeat(depth);
    if (depth > 4) return;
    if (type.isUnionType()) {                                  // narrowing guard => getTypes() exists
      lines.push(pad + "union");
      for (const t of type.getTypes()) describe(t, depth + 1);
    } else if (type.isObjectType() && type.objectFlags & ObjectFlags.Anonymous) {
      // expand only anonymous object/function types; expanding number[] would list every Array method
      lines.push(pad + "object " + checker.typeToString(type));
      for (const prop of type.getProperties()) {
        lines.push(pad + "  ." + prop.name + (prop.flags & SymbolFlags.Optional ? "?" : ""));
        describe(checker.getTypeOfSymbol(prop), depth + 2);
      }
      for (const sig of type.getCallSignatures()) lines.push(pad + "  call => " + checker.typeToString(sig.getReturnType()));
    } else {
      lines.push(pad + checker.typeToString(type) + (type.flags & TypeFlags.Null ? " (null)" : ""));
    }
  };
  for (const name of ["v", "f"]) {
    const sym = checker.resolveName(name, SymbolFlags.Value, { document: "/p/m.ts", position: text.length });
    describe(checker.getTypeOfSymbol(sym));
  }
  console.log(lines.join("\n"));
  assert.ok(lines.includes("union") && lines.some((l) => l.trim() === "null (null)") && lines.some((l) => l.includes("call => Promise<string>")));
} finally {
  api.close();
}
```

## 10. Assignability probes

```js
// recipe: assignability
import assert from "node:assert";
import { API } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const text = 'export declare const lit: "a";\ntype T = { x: string };\nexport declare const t: T;\n';
const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })], ["/p/m.ts", text]]),
  });
  const { checker } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const lit = checker.getTypeOfSymbol(checker.getSymbolAtPosition("/p/m.ts", text.indexOf("lit")));
  const results = [
    checker.isTypeAssignableTo(lit, checker.getStringType()),              // true
    checker.isTypeAssignableTo(lit, checker.getNumberType()),              // false
    checker.isTypeAssignableTo(checker.getStringLiteralType("a"), lit),    // true
    checker.isTypeAssignableTo(checker.getStringType(), checker.getUnknownType()), // true
  ];
  console.log(results);
  assert.deepStrictEqual(results, [true, false, true, true]);
} finally {
  api.close();
}
```

## 11. Async flavor, and why `Promise.all` matters

```js
// recipe: async
import assert from "node:assert";
import { API } from "typescript/async";
import { formatSyntaxKind, isIdentifier } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p", collectTiming: true });
try {
  const snapshot = await api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", "{}"], ["/p/m.ts", "export const x = [1, 2, 3];\nconst y = x.map(String);\n"]]),
  });
  const project = snapshot.getConfiguredProject("/p/tsconfig.json");            // sync
  const file = await project.program.getSourceFile("/p/m.ts");
  const sym = await project.checker.getSymbolAtPosition("/p/m.ts", file.text.indexOf("x ="));
  console.log(await project.checker.typeToString(await project.checker.getTypeOfSymbol(sym)));   // number[]
  const decl = await sym.declarations[0].resolve();                             // NodeHandle.resolve is async here
  console.log(formatSyntaxKind(decl.kind), decl.getText());

  // Requests issued in the same tick are sent as ONE batch. Sequential awaits cost one round trip each.
  const ids = [];
  file.forEachChild(function visit(n) { if (isIdentifier(n)) ids.push(n); n.forEachChild(visit); });
  await api.resetTimingInfo();
  const types = await Promise.all(ids.map((id) => project.checker.getTypeAtLocation(id)));
  const { totals } = await api.getTimingInfo();
  console.log(ids.length, "lookups in", totals.requestCount, "request(s)");
  assert.strictEqual(totals.requestCount, 1);
  assert.strictEqual(types.length, ids.length);
  await snapshot.dispose();
} finally {
  await api.close();
}
```

Array overloads (`getTypeAtLocation(nodes[])`, `getSymbolAtLocation(nodes[])`, `getTypeOfSymbol(symbols[])`) batch too.
`using _ = api.batchContext()` holds back every request until the block ends, for batching across awaits you don't control.

## 12. Real-disk project

```js
// recipe: real-disk (needs a real project; the verify harness creates one and sets TS7_DEMO_DIR)
import assert from "node:assert";
import { API } from "typescript/sync";
import path from "node:path";

const root = process.env.TS7_DEMO_DIR;
if (!root) { console.log("skipped (no TS7_DEMO_DIR)"); process.exit(0); }
const api = new API({ cwd: root });
try {
  const snapshot = api.createSnapshot({ openProjects: ["tsconfig.json"] });            // relative to cwd is fine
  const project = snapshot.getConfiguredProject(path.join(root, "tsconfig.json"));   // so is the lookup; the id is absolute
  const roots = project.program.getRootFileNames();                                   // the tsconfig's files, no libs
  console.log(roots.length, "root files;", project.program.getSemanticDiagnostics().length, "semantic diagnostics");
  assert.ok(roots.length > 0);
} finally {
  api.close();
}
```

Monorepos: `openProjects: [a, b]` loads several tsconfigs in one snapshot; `snapshot.getProjects()` returns them all. For a file whose
owning tsconfig you don't know: `createSnapshot({ openFiles: [file] })` then `await snapshot.getDefaultProjectForFile(file)`.

## 13. Cross-file usage: find unused exports

```js
// recipe: unused-exports
import assert from "node:assert";
import { API, SymbolFlags } from "typescript/sync";
import { isIdentifier } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, module: "nodenext" } })],
      ["/p/src/math.ts", "export const add = 1; export const sub = 2; export type Unused = string;"],
      ["/p/src/main.ts", 'import { add } from "./math.js"; console.log(add);'],
    ]),
  });
  const { checker, program } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const rootFiles = program.getRootFileNames();
  const resolve = (sym) => (sym.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
  const usedFrom = new Map();                                    // target symbol id -> files using it
  for (const file of rootFiles) {
    const sf = program.getSourceFile(file);
    const idents = [];
    sf.forEachChild(function visit(n) { if (isIdentifier(n)) idents.push(n); n.forEachChild(visit); });
    for (const sym of checker.getSymbolAtLocation(idents)) {       // one batched round trip per file
      if (!sym) continue;
      const target = resolve(sym);
      if (checker.isUnknownSymbol(target)) continue;
      if (!usedFrom.has(target.id)) usedFrom.set(target.id, new Set());
      usedFrom.get(target.id).add(file);
    }
  }
  const unused = [];
  for (const file of rootFiles) {
    const moduleSymbol = checker.getSymbolOfSourceFile(file);
    if (!moduleSymbol) continue;
    const sf = program.getSourceFile(file);
    for (const exp of checker.getExportsOfModule(moduleSymbol)) {
      const users = [...(usedFrom.get(resolve(exp).id) ?? [])].filter((f) => f !== file);
      if (users.length) continue;
      const decl = exp.declarations[0].resolve();
      const lc = sf.getLineAndCharacterOfPosition((decl.name ?? decl).getStart());
      console.log(`${file}:${lc.line + 1}:${lc.character + 1} ${exp.name}`);
      unused.push(exp.name);
    }
  }
  assert.deepStrictEqual(unused.sort(), ["Unused", "sub"]);
} finally {
  api.close();
}
```

`program.getSourceFileNames()` would include every `lib.*.d.ts` (about 90 files); `getRootFileNames()` is what the tsconfig names.

## 14. Parse a snippet without a project

```js
// recipe: parse-only
import assert from "node:assert";
import { API } from "typescript/sync";
import { formatSyntaxKind, ScriptKind } from "typescript/ast";

const api = new API();
try {
  const lease = api.createSourceFile("/virtual/snippet.tsx", "const el = <div>{1 + 2}</div>; // hi\n", { scriptKind: ScriptKind.TSX });
  const sf = lease.sourceFile;                                    // a full remote SourceFile, no checker
  const kinds = sf.statements.map((s) => formatSyntaxKind(s.kind));
  console.log(kinds, sf.languageVariant);
  lease.dispose();                                                 // release it on the server when done
  assert.deepStrictEqual(kinds, ["VariableStatement"]);
} finally {
  api.close();
}
```

`api.createSourceFileFromFile(path)` parses a file from disk the same way. Use this for syntax-only tools (linters, outline,
codemods) instead of synthesizing a tsconfig.

## 15. Programs without a tsconfig; emit; transpile

```js
// recipe: program-emit
import assert from "node:assert";
import { API, ModuleKind, ScriptTarget } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  // A synthetic program: root files + compiler options, no tsconfig. Created inside a snapshot so it can use the virtual FS.
  const snapshot = api.createSnapshot({
    fileSystem: createFileSystemWithLib([["/p/a.ts", "export enum E { A }\nexport const f = (x: number): string => String(x);\n"]]),
    createPrograms: [{ rootFiles: ["/p/a.ts"], compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, declaration: true } }],
  });
  const program = snapshot.operation.createdPrograms[0];          // id like "/dev/null/synthetic/1"
  const out = program.emitToString();                              // nothing is written
  for (const [name, file] of out.outputFiles) console.log("---", name, "\n" + file.text);
  assert.deepStrictEqual([...out.outputFiles.keys()].sort(), ["/p/a.d.ts", "/p/a.js"]);

  // Single-file transpile (no type checking), like ts.transpileModule:
  const t = api.transpileModule("const x: number = 1; export default x;", { compilerOptions: { module: ModuleKind.CommonJS } });
  console.log(t.outputText);
  assert.match(t.outputText, /exports\.default = x/);
} finally {
  api.close();
}
```

On the host file system, `api.createProgram(rootFiles, compilerOptions)` creates the same kind of program directly (dispose it with
`program.dispose()`), `api.parseCommandLine(argv)` turns `tsc`-style flags into `{ fileNames, options }`, and `program.emit()`
writes the outputs. `getJavaScriptEmit(files)` / `getDeclarationEmit(files)` emit selected files regardless of `noEmit`.

## 16. Sync batching with `.gen` and `api.batch`

```js
// recipe: sync-batch
import assert from "node:assert";
import { API } from "typescript/sync";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    fileSystem: createFileSystemWithLib([["/p/tsconfig.json", "{}"], ["/p/m.ts", "export function add(a: number) { return a }\n"]]),
  });
  const { checker, program } = snapshot.getConfiguredProject("/p/tsconfig.json");
  const name = program.getSourceFile("/p/m.ts").statements[0].name;
  // Every sync method that talks to the server has a .gen twin; api.batch runs them in one round trip.
  const [type, symbol] = api.batch(checker.getTypeAtLocation.gen(name), checker.getSymbolAtLocation.gen(name));
  console.log(symbol.name, checker.typeToString(type));
  assert.strictEqual(checker.typeToString(type), "(a: number) => number");
} finally {
  api.close();
}
```
