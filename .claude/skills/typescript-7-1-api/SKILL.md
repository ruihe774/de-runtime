---
name: typescript-7-1-api
description: How to use the TypeScript 7.1 (native, Go-based) programmatic JS API - `typescript/sync`, `typescript/async`, `typescript/ast`, `typescript/ast/factory`, `typescript/fs` - without reading its source. Use this skill whenever code imports any of those (or a Bun-style `typescript@7.1.x/...` specifier), whenever the user wants to parse TypeScript, walk an AST, query the type checker, get diagnostics, find references, emit or transpile, print or transform nodes, or build lint/codegen/codemod/analysis tooling on TypeScript 7.1 / tsgo. Also use it to port code from the 7.0 `typescript/unstable/*` API (`updateSnapshot`, `project.emitter`, `createVirtualFileSystem`) or from the old `ts.*` API, and when `ts.createProgram`/`ts.factory` is undefined or a `typescript/unstable/...` import fails on typescript@7.1, even if the user never says "API".
---

# TypeScript 7.1 programmatic API (v7.1.1-rc)

TypeScript 7 is a Go rewrite of the compiler. 7.0 shipped only an unstable API under `typescript/unstable/*`; **7.1 ships the
new API under plain subpaths** (`typescript/sync`, `typescript/async`, ...), with a different snapshot/file-system model. It is
**not** the old `ts.*` API (`ts.createProgram`, `ts.factory`, `ts.transform`, language-service objects) and not the 7.0
`unstable` API either. Your training data describes neither, so do not pattern-match from memory: use the signatures here.
They were read from the `typescript@7.1.1-rc` declarations and every example was executed against that package.

Check the installed version first (`node -p 'require("typescript/package.json").version'`). On 7.1.x everything here applies. On
7.0.x the paths are `typescript/unstable/*` and the model differs (see `references/migrating-from-7.0.md`). On anything newer,
re-check claims against `node_modules/typescript/dist/**/*.d.ts`, which are authoritative.

## Entry points

`import ts from "typescript"` gives only `version`/`versionMajorMinor`. Everything else is a subpath:

| Specifier | What it is |
|---|---|
| `typescript/sync` | `API` + `Snapshot`, `Project`, `Program`, `Checker`, `LanguageService`, `Printer`, `Symbol`, `Signature`, type guards, checker enums, `formatDiagnostics*`. Blocking calls. Easiest for scripts. |
| `typescript/async` | Same surface; every call that reaches the server returns a `Promise`. Needed for LSP pipes; requests issued in the same tick are batched. |
| `typescript/fs` | `createFileSystem`, `createFileSystemWithLib`, `createFileSystemLayer`, `createFileSystemFromSnapshot` (virtual files for a snapshot), `serverFS` sentinels |
| `typescript/ast` | Node types, `SyntaxKind` and other syntax enums, `isXxx` guards, `visitEachChild`, token navigation, scanner, JSDoc helpers, and `factory` (namespace) |
| `typescript/ast/factory` | `createXxx` / `updateXxx` / `cloneNode` / `createNodeArray` as plain functions |
| `typescript/ast/is`, `.../ast/visitor`, `.../ast/clone`, `.../ast/scanner`, `.../ast/utils` | Sub-modules, all re-exported from `typescript/ast` |
| `typescript/path` | Path brands and helpers (`toRootedFilePath`, `pathKey`, `CaseSensitivity`) |
| `typescript/proto` | Wire/response types (`CompilerOptions`, `Diagnostic`, `DocumentIdentifier`, ...) |
| `typescript/sync/transport`, `typescript/async/transport`, `typescript/wasm` (experimental), `typescript/vscode` | Custom transports, the WebAssembly build, the VS Code extension API. Rarely needed. |

The package is ESM. Node >= 16.20 runs it; the native binary comes from the optional dependency
`@typescript/typescript-<platform>-<arch>`. With auto-install enabled, Bun can import `typescript@7.1.1-rc/async` directly, which pins the version.

## Mental model

```
API ──spawns──▶ native server process (tsc --api; you never talk to it directly)
 ├─ printer : Printer            printNode / printFile / createEmitContext (no project needed)
 ├─ createSourceFile(...)        parse one file, no project          transpileModule(...)   single-file transpile
 ├─ createProgram(roots, opts)   program without a tsconfig          parseConfigFile / parseCommandLine
 └─ createSnapshot(params) ─▶ Snapshot          immutable state of all loaded projects at one moment
        ├─ getConfiguredProject(tsconfig) / getProject(id) / getProjects() ─▶ Project
        │      ├─ program         : Program          files, diagnostics, emit, module resolution
        │      ├─ checker         : Checker          symbols, types, signatures, references in a file
        │      └─ languageService : LanguageService  cross-file references, completions, import edits, formatting
        ├─ operation.createdPrograms   synthetic programs asked for with createPrograms
        └─ update(params) ─▶ new Snapshot            derived state; the old snapshot keeps working
```

- **Out of process.** Every checker call is a round trip. Use the array overloads (`getSymbolAtLocation(nodes[])`,
  `getTypeAtLocation(nodes[])`, `getTypeOfSymbol(symbols[])`), `Promise.all` in async (same-tick requests become one batch,
  verified), or `api.batch(x.gen(...), y.gen(...))` in sync.
- **Remote, read-only AST.** `program.getSourceFile(path)` returns a lazily decoded `SourceFile`; assigning a property throws.
  Build new nodes with the factory and print them, or compute text edits from positions.
- **Handles.** `Symbol`, `Type`, `Signature` are client objects with ids. Their getters (`type.getSymbol()`,
  `symbol.getMembers()`, `sig.getParameters()`) fetch on first use and cache. In **async** they return Promises.
  Declarations are `NodeHandle`s: `handle.resolve()` gives the node.
- **Snapshots are immutable and lazy.** `snapshot.update(...)` marks affected projects `dirty` and *keeps their old program* unless you
  pass `ensurePrograms: true` (or a list of ids). Nothing on disk is watched: report edits with `fileNotifications`. Never mix
  objects from different snapshots.
- **Lifecycle.** `api.close()` (async: `await`) disposes everything and stops the server; always close in `finally` or the
  process may hang. `API`, `Snapshot`, `Program`, `RetainedSourceFile` are disposable (`using` / `await using` work on runtimes
  that support explicit resource management: Bun yes, Node 22 no).
- **Positions are UTF-16 offsets** (JS string indices); lines/characters are 0-based.
- **Paths.** Give absolute paths (relative ones resolve against `cwd`). `DocumentIdentifier` = `"/abs/file.ts"` or
  `{ uri: "file:///..." }`. A configured project's id is its absolute tsconfig path.

## Quick start (sync)

```js
// recipe: quickstart
import { API, formatDiagnostics } from "typescript/sync";
import { isFunctionDeclaration } from "typescript/ast";
import { createFileSystemWithLib } from "typescript/fs";

const api = new API({ cwd: "/p" });                        // spawns the native server
try {
  const snapshot = api.createSnapshot({
    openProjects: ["/p/tsconfig.json"],
    // Omit fileSystem to read the real disk. With a virtual FS, use ...WithLib or lib.*.d.ts is missing.
    fileSystem: createFileSystemWithLib([
      ["/p/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })],
      ["/p/src/user.ts", "export interface User { name: string }\nexport function greet(u: User) { return u.name }\n"],
    ]),
  });
  const project = snapshot.getConfiguredProject("/p/tsconfig.json");
  if (!project) throw new Error("tsconfig not found / not loaded");      // missing projects give undefined
  const { program, checker } = project;

  const diags = program.getSemanticDiagnostics();                         // all files; or pass a file / files
  console.log(formatDiagnostics(diags, program) || "no errors");

  for (const fileName of program.getRootFileNames()) {                   // the tsconfig's files (no libs)
    const file = program.getSourceFile(fileName);
    file.forEachChild(function visit(node) {
      if (isFunctionDeclaration(node) && node.name) {
        const symbol = checker.getSymbolAtLocation(node.name);
        console.log(symbol.name, checker.typeToString(checker.getTypeOfSymbol(symbol)));   // greet (u: User) => string
      }
      node.forEachChild(visit);
    });
  }
} finally {
  api.close();
}
```

Async: import from `typescript/async`, `await` `api.createSnapshot`, `snapshot.update`, `program.getSourceFile`,
diagnostics, every checker/language-service call, `handle.resolve()`, `printer.print*` and the fetching getters of
`Symbol`/`Type`/`Signature`. Still synchronous: `snapshot.getConfiguredProject/getProject(s)/getProgram`, `program.getRootFileNames`,
plain fields, `type.isXxx()` guards, and all AST properties, `node.forEachChild` and AST helpers.

## Which API for which job

| Goal | Use |
|---|---|
| Diagnostics | `program.getSyntacticDiagnostics(file?)`, `getSemanticDiagnostics`, `getProgramDiagnostics`, `getGlobalDiagnostics`, `getConfigFileParsingDiagnostics`, `getDeclarationDiagnostics`, `getSuggestionDiagnostics`; print with `formatDiagnostics(diags, program)` |
| Type of an expression | `checker.getTypeAtLocation(node)` / `getTypeAtPosition(file, pos)` then `checker.typeToString(type)` |
| Symbol of a declaration / identifier | `checker.getSymbolOfDeclaration(decl)`, `checker.getSymbolAtLocation(node)`, `getSymbolAtPosition(file, pos)` |
| Module symbol / exports of a file | `checker.getSymbolOfSourceFile(file)` then `checker.getExportsOfModule(sym)` |
| Follow imports / re-exports | `checker.getAliasedSymbol(sym)` **only if** `sym.flags & SymbolFlags.Alias` (it throws otherwise) |
| References across files | `project.languageService.getReferencedSymbolsForNode(node, node.getStart())` |
| References in one file | `checker.getReferencesToSymbolInFile(file, symbol)` (misses other files' import aliases) |
| Completions | `project.languageService.getCompletionsAtPosition(file, pos, { includeSymbol: true })` |
| Add imports | `languageService.getImportEditsForSymbols(file, symbols)` -> `TextEdit[]` |
| Inspect a type | `type.isUnionType()` etc., `type.getProperties()`, `getCallSignatures()`, `getIndexInfos()`, `checker.getTypeArguments(ref)`, `checker.getBaseTypes(iface)` |
| Assignability | `checker.isTypeAssignableTo(a, b)`; probes via `getStringType()`, `getStringLiteralType("a")`, `getTypeFromTypeNode` |
| Docs | `checker.getDocumentationCommentOfSymbol`, `getJsDocTagsOfSymbol`; AST: `getJSDocTags(node)` |
| Generate code | `factory.createXxx` + `api.printer.printNode(node)`; types as nodes: `checker.typeToTypeNode`, `signatureToSignatureDeclaration` |
| Transform a file | `visitEachChild` + `api.printer.printFile(newSf)` (keeps comments outside replaced nodes); exact formatting: text edits |
| Emit / transpile | `program.emitToString()`, `emit()`, `getDeclarationEmit(files)`; `api.transpileModule(text, { compilerOptions })` |
| Parse only | `api.createSourceFile(name, text, { scriptKind })` -> lease with `.sourceFile`, `.dispose()` |
| No tsconfig | `createSnapshot({ createPrograms: [{ rootFiles, compilerOptions }] })` or `api.createProgram(roots, opts)`; checker via `program.getProject().checker` |
| Test on in-memory files | `createSnapshot({ fileSystem: createFileSystemWithLib([[path, text], ...]) })` |
| Edit loop / watch | `snapshot.update({ fileSystem: createFileSystemLayer(...) or fileNotifications, ensurePrograms: true })` |
| tsconfig only | `api.parseConfigFile(path)` -> `{ fileNames, options, raw, errors }` (reads the host disk) |

Exact signatures: `references/api-reference.md` (API/snapshot/checker side) and `references/ast-reference.md` (nodes, guards,
factory, visitor). Verified, copy-pasteable programs: `references/recipes.md`.

## Gotchas (all verified on 7.1.1-rc)

1. **No `unstable/` and no `updateSnapshot`.** `typescript/unstable/*` imports fail with "Package subpath ... is not defined by
   exports". `api.updateSnapshot` still exists at run time but is private: use `api.createSnapshot({ openProjects: [...] })`
   (an array; there is no `openProject`) and `snapshot.update(...)`. `project.emitter`, `project.rootFiles`,
   `project.compilerOptions` and `createVirtualFileSystem` are gone (`api.printer`, `program.getRootFileNames()`,
   `program.getCompilerOptions()`, `typescript/fs`).
2. **`update()` is lazy.** Without `ensurePrograms` you get the old program and `project.dirty === true`. On the real disk you also need
   `fileNotifications: { changed | created | deleted }` (or `{ invalidateAll: true }`): without it the cached text is reused even
   with `ensurePrograms`.
3. **Virtual FS needs the lib.** `createFileSystem(files)` is total: lib files are absent ("Cannot find global type 'Array'").
   Use `createFileSystemWithLib`. Entries are `[path, text]` tuples, not an object. `api.parseConfigFile` reads the host disk,
   not a snapshot's virtual FS.
4. **Missing things return `undefined`.** `getConfiguredProject` for an unloaded tsconfig, `getSourceFile` for an unknown file.
   `getSymbolAtPosition` past the end of a file returns the *module* symbol, so validate positions.
5. **Checker type getters always return a `Type`** (`getTypeOfSymbol`, `getTypeAtLocation`, `getDeclaredTypeOfSymbol`,
   `getBaseTypeOfLiteralType`, ...): `if (!type)` checks are dead code. Unknown types are the error type: `type.isErrorType()`.
   Exceptions that can be `undefined`: `getTypeAtPosition`, `getContextualType`, `getAwaitedType`, `getTypeOfPropertyOfType`.
6. **`getAliasedSymbol` / `getImmediateAliasedSymbol` throw on non-alias symbols** (server panic "Should only get alias here").
   Guard with `sym.flags & SymbolFlags.Alias`. Unresolved aliases give the unknown symbol: `checker.isUnknownSymbol(target)`.
7. **Heritage clause elements differ by kind.** Class `extends` entries are `ExpressionWithTypeArguments` (`.expression`); interface
   `extends` and class `implements` entries are `TypeReference` (`.typeName`, `.typeArguments`). In 7.0 all were
   `ExpressionWithTypeArguments`. Use `t.expression ?? t.typeName`.
8. **A class symbol's `getMembers()` includes its type parameters** (`T` of `Box<T>`, `SymbolFlags.TypeParameter`, type
   prints as `any`). Filter them when listing members.
9. **`objectFlags` exists only on object types.** Narrow first: `type.isObjectType() && type.objectFlags & ObjectFlags.Anonymous`.
10. **`SyntaxKind[node.kind]` can print an alias** (`FirstStatement` for a `VariableStatement`). Use `formatSyntaxKind(kind)` to
    display; compare with `node.kind === SyntaxKind.X` or guards.
11. **No free `forEachChild(node, cb)`.** Use `node.forEachChild(cb)` (stops at the first truthy return), `node.childrenIter()`, or
    `node.getChildren(sf)` (includes tokens/SyntaxList). `getTokenPosOfNode`, `isOuterExpression` and `skipOuterExpressions` are no
    longer exported in the typings (some still exist at run time; don't rely on them): use `node.getStart(sf)`.
12. **Factory calls are positional and exhaustive**, with `undefined` for absent parts, and some signatures changed in 7.1
    (`createDefaultClause(statements)`, `createModuleDeclaration(modifiers, keyword, name, attributes?, body?)`). Literals need
    `TokenFlags`; there is no `createTrue()`. Check `references/ast-factory-and-guards-index.md`.
13. **Printing.** `api.printer.printNode(node)` for fragments and checker-built nodes; `printFile(sf)` for files. Comments inside a
    replaced node are dropped and the printer normalizes formatting, so codemods that must keep the source intact should splice
    text from `node.getStart()`/`node.end` (apply edits from the end backwards).
14. **Async performance.** `for (...) await checker.x(...)` is one round trip per call; `Promise.all` sends one batch.
15. **`NodeHandle.path` and `SourceFile.path` are canonical keys** (`PathKey`, lower-cased on case-insensitive systems). Display
    `sourceFile.fileName`.
16. **Module resolution for scripts.** `typescript/*` resolves only from a file inside a directory whose `node_modules` has
    typescript@7.1; a scratch script in `/tmp` fails with "Cannot find package 'typescript'". Put scratch scripts in the project.
17. **Disposed snapshots throw** ("Snapshot is disposed"). Keep a snapshot alive while you use its projects, nodes or symbols.

## Verifying your environment

From a directory with typescript@7.1 installed: `node <skill>/scripts/smoke-test.mjs [/abs/tsconfig.json]` (hermetic in-memory
project without an argument). `node <skill>/scripts/verify-recipes.mjs` re-runs every recipe, useful after a version bump;
`scripts/gen-factory-index.mjs` regenerates the factory/guard index from the installed typings.

## Other references

- `references/migrating-from-7.0.md`: `typescript/unstable/*` (7.0) -> 7.1, call by call, with the behavior changes found when porting real tools
- `references/migrating-from-strada.md`: old `ts.*` -> 7.1, and when to keep TypeScript 6 instead
- `references/ast-factory-and-guards-index.md`: every `create*` signature, `update*` name and `is*` guard
- Official intro: "Announcing TypeScript 7.1 Beta" (devblogs.microsoft.com/typescript, 2026-10-20), sections "API" and "Snapshots".
  In an installed package, `node_modules/typescript/dist/api/{sync,async}/api.d.ts`, `dist/api/async/types.d.ts`,
  `dist/api/proto.generated.d.ts`, `dist/api/fs.d.ts`, `dist/ast/*.d.ts` and `enums/*.d.ts` are the authoritative surface.
