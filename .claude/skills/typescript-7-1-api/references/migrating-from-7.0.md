# Migrating from the 7.0 `typescript/unstable/*` API to 7.1

7.0 shipped an explicitly unstable API under `typescript/unstable/*`. 7.1 removes those paths (the `exports` map has no
`unstable/` entries, so old imports fail with `Package subpath './unstable/sync' is not defined by "exports"`) and ships the API at
plain subpaths with a reworked snapshot and file-system model. Most checker and AST code ports unchanged; project loading, file
systems, printing and a few AST shapes need edits. Everything below was checked against `typescript@7.0.2` and `7.1.1-rc`.

## Port checklist

1. Rewrite the imports (table 1). Bun-style pinned specifiers too: `typescript@7.0.2/unstable/async` -> `typescript@7.1.1-rc/async`.
2. Replace `api.updateSnapshot(...)` with `api.createSnapshot(...)` / `snapshot.update(...)` (table 2). Add `ensurePrograms` to
   every `update` whose results you read.
3. Replace `createVirtualFileSystem` + `new API({ fs })` with a request file system on the snapshot (table 3).
4. Replace `project.emitter` with `api.printer`, `project.rootFiles` with `program.getRootFileNames()`.
5. Find heritage-clause code that reads `.expression` and handle `TypeReference` (`.typeName`) for interfaces / `implements`.
6. Remove dead `undefined` checks on checker results that now always return a value, and narrow before `objectFlags`.
7. Replace AST helpers that left the public typings (`getTokenPosOfNode` -> `node.getStart(sf)`).
8. Move language-service calls (`getCompletionsAtPosition`, `getReferencedSymbolsForNode`, `getSignatureUsage`) from `checker` to
   `project.languageService`.
9. Type-check your tool against the 7.1 `.d.ts` (checkJs with a `paths` entry per specifier works for JS tools) to catch members that
   disappeared, then diff the tool's output before and after: shape changes (item 5) fail silently or with odd errors such as
   `getNodeRequestHandle requires a RemoteNode` (passing `undefined` where a node was expected).

## 1. Imports

| 7.0 | 7.1 |
|---|---|
| `typescript/unstable/sync` | `typescript/sync` |
| `typescript/unstable/async` | `typescript/async` |
| `typescript/unstable/ast` (+ `/factory`, `/is`, `/visitor`, `/clone`, `/scanner`, `/utils`) | `typescript/ast` (+ same subpaths); `factory` namespace also exported from `typescript/ast` |
| `typescript/unstable/fs` | `typescript/fs` (different contents, table 3) |
| `typescript/unstable/proto` | `typescript/proto` |
| — | `typescript/path`, `typescript/sync/transport`, `typescript/async/transport`, `typescript/wasm`, `typescript/vscode` |

## 2. Projects and snapshots

| 7.0 | 7.1 |
|---|---|
| `api.updateSnapshot({ openProject: p })` | `api.createSnapshot({ openProjects: [p] })` |
| `api.updateSnapshot({ openProjects, openFiles, closeProjects, closeFiles })` | same keys in `createSnapshot` / `snapshot.update` |
| `api.updateSnapshot({ fileChanges: { changed, created, deleted } })` | `snapshot.update({ fileNotifications: { changed, created, deleted }, ensurePrograms: true })` |
| `fileChanges: { invalidateAll: true }` | `fileNotifications: { invalidateAll: true }` |
| `api.updateSnapshot()` (re-snapshot) | `snapshot.update({ ensurePrograms: true })` |
| `snapshot.getProject(tsconfig)` | `snapshot.getConfiguredProject(tsconfig)`; `getProject(id)` takes a project id (absolute tsconfig path for configured projects) |
| `snapshot.getProjects()[0]` | prefer `getConfiguredProject(tsconfig)`: it says which project you mean |
| `project.rootFiles` | `project.program.getRootFileNames()` |
| `project.compilerOptions` | `program.getCompilerOptions()` / `project.parsedCommandLine.options` |
| `project.emitter.printNode(n)` | `api.printer.printNode(n)`; new `printFile(sf)`, `createEmitContext()` |
| `checker.getCompletionsAtPosition`, `getReferencedSymbolsForNode`, `getSignatureUsage` | `project.languageService.*` (same parameters) |
| `api.internal.startCPUProfile` ... | `api.debug.*` |
| — (no emit) | `program.emit()`, `emitToString()`, `getJavaScriptEmit`, `getDeclarationEmit`, `api.transpileModule` |
| — (parse via a project only) | `api.createSourceFile(name, text, { scriptKind })` |
| — (tsconfig required) | `createSnapshot({ createPrograms: [{ rootFiles, compilerOptions }] })`, `api.createProgram(...)` |

**Behavior change: `update()` is lazy.** 7.0's `updateSnapshot({ fileChanges })` rebuilt programs. 7.1's `update` marks the
project `dirty` and returns the *old* program unless `ensurePrograms` is given (verified). A port that drops `ensurePrograms`
compiles, runs, and silently reports stale results.

## 3. Virtual file systems

| 7.0 | 7.1 |
|---|---|
| `const fs = createVirtualFileSystem({ "/a.ts": text })`; `new API({ cwd: "/", fs })` | `new API({ cwd: "/p" })`; `api.createSnapshot({ fileSystem: createFileSystemWithLib([["/p/a.ts", text]]), ... })` |
| lib files came from the real install automatically | `createFileSystem` is total (no lib: "Cannot find global type 'Array'"); use `createFileSystemWithLib` |
| `fs.writeFile(p, t)` then `updateSnapshot({ fileChanges: { changed: [p] } })` | `snapshot.update({ fileSystem: createFileSystemLayer([[p, t]]), ensurePrograms: true })` (new files in a layer are matched by the tsconfig globs on their own; new files on the real disk need `fileNotifications: { created }`) |
| `fs.removeFile(p)` | layer with `{ removedPaths: [p] }` + `fileNotifications: { deleted: [p] }` |
| `FileSystem` callbacks, all optional, `undefined` = use disk | `FileSystemCallbacks`, all required; return `serverFS.useOS` to use the disk (`typescript/fs`) |

## 4. AST changes

- **Heritage clauses:** interface `extends` and class `implements` elements are now `TypeReference` nodes (`typeName`,
  `typeArguments`); only class `extends` stays `ExpressionWithTypeArguments` (`expression`). Code like
  `checker.getSymbolAtLocation(t.expression)` gets `undefined` and crashes in the client. Use `t.expression ?? t.typeName`.
- `getTokenPosOfNode`, `isOuterExpression`, `skipOuterExpressions` are gone from the typings (they still exist at run time in
  7.1.1-rc, but are internal): `node.getStart(sourceFile)`.
- `SourceFile.path` / `NodeHandle.path` are `PathKey` (canonical); `fileName` is `RootedFilePath`.
- Factory signature changes: `createDefaultClause(statements)`, `createModuleDeclaration(mods, keyword, name, attributes?, body?)`,
  `createFunctionTypeNode`/`createConstructorTypeNode` require `type`, `createHeritageClause` takes `HeritageClauseElement[]`,
  several parameters became optional (`createArrowFunction`'s `=>` token, `createPropertyAssignment`'s `type`, ...). Diff the
  calls you use against `ast-factory-and-guards-index.md`.
- New: `childrenIter`, `getChildren`, `getFirstToken`/`getLastToken`, `getModifiers`, `findAncestor`, `getCombinedModifierFlags`,
  `getCombinedNodeFlags`, `getNameOfDeclaration`, optional-chain and type-only guards.

## 5. Checker and type changes

- Return types tightened: `getTypeOfSymbol`, `getDeclaredTypeOfSymbol`, `getTypeAtLocation`, `getBaseTypeOfLiteralType`,
  `getNonNullableType`, `getWidenedType`, `getReturnTypeOfSignature`, ... are typed `Promise<Type>` (never `undefined`); `checker.getBaseTypes(iface)`
  returns `[]` when there are none (`type.getBaseTypes()` still gives `undefined` for non-class/interface types). Delete `if (!type)` / `?? type` fallbacks; detect failures with `type.isErrorType()`.
  Careful: an unknown symbol's type and a **type parameter symbol's** "type" print as `any`; if your old code relied on `!type` to
  skip such members, skip by flag instead (`symbol.flags & SymbolFlags.TypeParameter`). Class symbols' `getMembers()` include their
  type parameters in both versions.
- `Type` is now an interface with fetching methods (`getProperties`, `getCallSignatures`, `getConstructSignatures`, `getIndexInfos`,
  `getApparentType`, `getNonNullableType`, ...) and more guards (`isMappedType`, `isUniqueESSymbolType`, `isTupleTypeTarget`).
  `objectFlags` is declared only on `ObjectType`: `type.isObjectType() && type.objectFlags & ...`.
- `isTupleType` (method, free function) now means "tuple type *reference*"; tuple metadata lives on the target (`isTupleTypeTarget`).
  `type.isTupleType()` is local; `checker.isTupleType(type)` is a round trip with the same answer for references.
- New checker methods: `getSymbolOfSourceFile`, `getSymbolOfDeclaration`, `getSymbolsInScope`, `getStringLiteralType` & co,
  `signatureToString`, `symbolToString`, `getTypeOfPropertyOfType`, `getRootSymbols`, `getFullyQualifiedName`, `isReadonlySymbol`, ...
  `Signature` gained `getReturnType()`, `getTypeArguments()`.
- `Symbol.declarations` are `NodeHandle<Declaration>`; `handle.resolve()` works as before. Symbols are no longer constructible.
- `Diagnostic` gained `startPosition`/`endPosition` (0-based line/character), `sourceLines`, `source`; `formatDiagnostics*` helpers are
  exported.

## 6. Async

Same as 7.0 for awaiting. New: requests from one tick are batched automatically (prefer `Promise.all` over sequential awaits),
`api.batchContext()` for manual batching, and `API`/`Snapshot`/`Program` implement `Symbol.asyncDispose`.
