# Migrating from the old `ts.*` API ("Strada", TypeScript <= 6.0) to the 7.1 API

## What changed

TypeScript 7 is a Go program. The old in-process JS compiler API (`ts.createProgram`, `ts.createSourceFile`, `ts.factory`,
`ts.transform`, `ts.createLanguageService`, `ts.sys`) was not ported. 7.0 had only an unstable out-of-process API; 7.1 ships the
new API described in this skill: a client (`typescript/sync` or `/async`) driving a native server process, a remote read-only
AST, and immutable snapshots. The root `typescript` module exports only `version` and `versionMajorMinor`.

## Decide whether to port

- **The tool depends on a library built on the old API** (typescript-eslint, ts-morph, ts-jest, older framework tooling): keep
  TypeScript 6 for that library (7.0's announcement recommended the compat package `typescript@npm:@typescript/typescript6`) until it
  supports 7.1, and run 7's `tsc` separately.
- **Your own tool, willing to rewrite its compiler layer:** port to 7.1 using the mapping below; pin the minor version.
- **Only need diagnostics or emit:** run the `tsc` binary, or `createSnapshot` + `getSemanticDiagnostics()` / `emitToString()`.

## Call-by-call mapping

| Old API | 7.1 |
|---|---|
| `ts.version` | `import { version } from "typescript"` |
| `ts.createProgram(rootNames, options)` | `api.createProgram(rootNames, options)` (host FS) or `api.createSnapshot({ createPrograms: [{ rootFiles, compilerOptions }], fileSystem })` -> `snapshot.operation.createdPrograms[0]` |
| program from a tsconfig | `api.createSnapshot({ openProjects: [tsconfig] }).getConfiguredProject(tsconfig)` |
| `ts.readConfigFile` + `parseJsonConfigFileContent` | `api.parseConfigFile(path)` or `readConfigFile` + `parseJsonConfigFileContent` on `api` |
| `ts.parseCommandLine(argv)` | `api.parseCommandLine(argv)` |
| `ts.createSourceFile(name, text, target)` | `api.createSourceFile(name, text, { scriptKind })` -> `{ sourceFile, dispose() }` |
| `ts.transpileModule(text, { compilerOptions })` | `api.transpileModule(text, { compilerOptions })` |
| `program.emit()` / `writeFile` callback | `program.emit()` / `program.emitToString()` (in-memory outputs) |
| `program.getTypeChecker()` | `project.checker`; for a program from `createProgram`/`createPrograms`: `program.getProject().checker` |
| `program.getSourceFile(n)` / `getSourceFiles()` | `program.getSourceFile(n)` / `getSourceFileNames()` (names, includes libs) |
| `program.getRootFileNames()` | same |
| `ts.getPreEmitDiagnostics(program)` | concatenate `getConfigFileParsingDiagnostics`, `getProgramDiagnostics`, `getSyntacticDiagnostics`, `getSemanticDiagnostics` (+ `getGlobalDiagnostics`, `getDeclarationDiagnostics`) |
| `ts.formatDiagnostics(diags, host)` / `...WithColorAndContext` | same names from `typescript/sync`; the `Program` is the host |
| `ts.flattenDiagnosticMessageText(d.messageText)` | `d.text` (chain in `d.messageChain`; `flattenDiagnosticMessage` exists) |
| `d.file`, `d.start`, `d.length` | `d.fileName`, `d.pos`, `d.end - d.pos`; `d.startPosition` is `{ line, character }` |
| `ts.forEachChild(n, cb)` | `n.forEachChild(cb)` |
| `ts.SyntaxKind`, `NodeFlags`, `ModifierFlags`, `TypeFlags`, `SymbolFlags`, `ObjectFlags` | same names: syntax enums from `typescript/ast`, checker enums from `typescript/sync` |
| `ts.isIdentifier` ... | same names from `typescript/ast` |
| `ts.factory.createX` | `factory.createX` from `typescript/ast` (positional, exhaustive) |
| `ts.visitEachChild(n, v, ctx)` | `visitEachChild(n, v)` |
| `ts.createPrinter().printNode(hint, n, sf)` / `printFile` | `api.printer.printNode(n)` / `printFile(sf)` |
| `ts.addSyntheticLeadingComment`, `setEmitFlags` | `api.printer.createEmitContext()` methods, pass `{ emitContext }` when printing |
| `checker.getSymbolAtLocation`, `getTypeAtLocation`, `getTypeOfSymbolAtLocation`, `getDeclaredTypeOfSymbol`, `typeToString`, `typeToTypeNode`, `getSignaturesOfType`, `getResolvedSignature`, `getContextualType`, `getAliasedSymbol`, `getExportsOfModule`, `isTypeAssignableTo` | same names (async: Promises) |
| `type.getProperties()`, `getCallSignatures()`, `getApparentProperties()` | same names on `Type` |
| `type.symbol`, `aliasSymbol`, `aliasTypeArguments` | `type.getSymbol()`, `getAliasSymbol()`, `getAliasTypeArguments()` |
| `(type as UnionType).types`, `type.isUnion()` | `type.isUnionType() && type.getTypes()` (guards have a `Type` suffix) |
| `symbol.declarations` (nodes) | `NodeHandle`s: `handle.resolve()` |
| `symbol.members` / `exports` | `symbol.getMembers()` / `getExports()` (Maps keyed by escaped name) |
| `ts.getJSDocTags(node)` | `getJSDocTags(node)` from `typescript/ast` |
| `languageService.getCompletionsAtPosition` | `project.languageService.getCompletionsAtPosition(file, pos, opts?)` |
| `languageService.findReferences` | `project.languageService.getReferencedSymbolsForNode(node, pos)` |
| `ts.createLanguageService(host)` | none; the server owns state, you drive it with snapshots |
| `ts.createWatchProgram` | none; watch yourself, then `snapshot.update({ fileNotifications, ensurePrograms: true })` |
| `ts.sys`, `CompilerHost` | none; custom contents via `typescript/fs` request file systems or `new API({ fs: FileSystemCallbacks })` |
| custom transformers (`before`/`after`) | none; transform ASTs yourself and print, or post-process emit output |
| tsserver plugins | none; content mappers (tsconfig `"contentMappers"`, `tsc --runExternalCode`) handle non-TS file types |
