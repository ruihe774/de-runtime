# API reference: `typescript/sync` and `typescript/async` (v7.1.1-rc)

Contents: constructing the API · API · snapshot params · Snapshot · Project · Program · Checker · LanguageService ·
Printer and EmitContext · Symbol · Type and subtypes · Signature · NodeHandle · file systems · diagnostics ·
async specifics · sync batching · enums and helpers · LSP / transports.

Both modules have the same shape. Signatures below are the **async** form as declared; in **sync**, drop the `Promise<>`
(and every server-calling method also has a `.gen(...)` generator twin for `api.batch`). Authoritative types:
`node_modules/typescript/dist/api/async/api.d.ts`, `.../async/types.d.ts`, `.../proto.generated.d.ts`, `.../fs.d.ts`.

## Constructing the API

```ts
new API(options?: ClientSpawnOptions | AsyncClientTransportOptions)   // spawns `tsc --api` as a child process
API.fromLSPConnection({ pipe }): Promise<API<true>>                 // attach to a language server's API pipe
```

`ClientSpawnOptions`: `cwd?` (base for relative paths; default `process.cwd()`), `tsserverPath?` (default: the bundled binary),
`fs?: FileSystemCallbacks` (host-FS callbacks, see below), `useCaseSensitiveFileNames?`, `runExternalCode?` (allow content
mappers), `maxResponseBytesPerPage?`, `collectTiming?` (or env `TS_API_TIMING_DIR`).

## `API`

| Member | Notes |
|---|---|
| `createSnapshot(params?)` | New immutable `Snapshot` (params below). With `createPrograms`, `snapshot.operation.createdPrograms` is a tuple of the new `Program`s. |
| `printer: Printer` | `printNode`, `printFile`, `createEmitContext` (needs no snapshot) |
| `createSourceFile(fileName, text, { scriptKind? }?)` / `createSourceFileFromFile(file, opts?)` | Parse without a project. Returns `RetainedSourceFile { sourceFile, dispose() }`. |
| `retainSourceFile(sf)` | Keep a snapshot's `SourceFile` alive after the snapshot is disposed (a lease) |
| `createProgram(rootFiles, compilerOptions, { projectReferences?, moduleResolver? }?)` | Program from the host FS without a tsconfig (`program.dispose()` when done) |
| `transpileModule(text, { compilerOptions?, fileName?, reportDiagnostics? }?)` / `transpileModuleFromFile(file, ...)` | `{ outputText, diagnostics?, sourceMapText? }`; no type checking |
| `transpileDeclaration(text, opts?)` / `transpileDeclarationFromFile` | Isolated declaration emit |
| `parseConfigFile(file)` | `ParsedCommandLine { fileNames, options, raw, errors, projectReferences?, ... }` (host disk) |
| `readConfigFile(file)`, `parseConfigFileTextToJson(name, text)`, `parseJsonConfigFileContent(json, { configDirectory } \| { configFileName })` | Lower-level config steps |
| `parseCommandLine(argv: string[])` | `tsc`-style flags -> `ParsedCommandLine` |
| `createModuleResolver(compilerOptions, { moduleResolutions?, resolveModuleName? }?)` | `ModuleResolver.resolveModuleName(name, containingDir, mode?, { snapshot? })`, `resolveTypeReferenceDirective(...)`; pass as `createPrograms[i].options.moduleResolver` to plug in custom resolution |
| `getSymbol(node)` | Binder symbol of a remote node (also the free function `getSymbol(node)`); throws for synthesized nodes |
| `batchContext()` (async) / `batch(...gens)` (sync) | Manual request batching (see below) |
| `getCurrentDirectory()`, `getCanonicalFileName(f)`, `getNewLine()` | Also make `API` a `FormatDiagnosticsHost` |
| `getDefaultFormatCodeSettings()`, `getEffectiveTypeRoots(opts)`, `getTsBuildInfoEmitOutputFilePath(opts)` | Misc |
| `runWithTemporaryFileUpdate(snapshot, file, newText, cb)` | Run `cb(newSnapshot)` against an edited copy, then discard it |
| `getTimingInfo()` / `resetTimingInfo()` | `{ enabled, totals: { requestCount, roundTripMs, bytesSent, ... }, recentRequests }` |
| `debug` | `startCPUProfile(dir)`, `stopCPUProfile()`, `saveHeapProfile(dir)` |
| `clearSourceFileCache()` | Drop client-side cached source files |
| `close()` / `[Symbol.asyncDispose]` (sync: `[Symbol.dispose]`) | Dispose snapshots/leases and stop the server |
| `getCurrentLanguageServerSnapshot(changes?, base?)` | Only on `API<true>` from `fromLSPConnection` |

## Snapshot params (`CreateSnapshotParams`, also accepted by `snapshot.update`)

```ts
{
  openProjects?: DocumentIdentifier[];     // tsconfig.json files to load (ref-counted across snapshots)
  closeProjects?: DocumentIdentifier[];
  openFiles?: DocumentIdentifier[];        // like LSP didOpen: finds the owning tsconfig or uses the inferred project
  closeFiles?: DocumentIdentifier[];
  createPrograms?: { rootFiles: DocumentIdentifier[] | null; compilerOptions: RawCompilerOptions;
                     options?: { projectReferences?, moduleResolver?: ModuleResolver } }[];
  reconfigurePrograms?: { id: SyntheticProjectId; rootFiles; compilerOptions; options? }[];
  removePrograms?: SyntheticProjectId[];
  ensurePrograms?: true | ProjectId[];     // rebuild dirty programs now (update() is lazy without it)
  fileSystem?: RequestFileSystem;          // from typescript/fs; default: host disk
  fileNotifications?: { invalidateAll?: boolean; changed?; created?; deleted?: DocumentIdentifier[] };
  userPreferences?: UserPreferences; prepareAutoImports?: DocumentIdentifier;
}
```

`RawCompilerOptions` use numeric enums: `{ target: ScriptTarget.ES2022, module: ModuleKind.NodeNext, jsx: JsxEmit.ReactJSX }`
(enums exported from `typescript/sync`/`async`).

## `Snapshot`

`id`, `operation: { createdPrograms?, openedFiles? }`, `getProjects()`, `getConfiguredProject(tsconfigPath)`,
`getProject(id)`, `getProgram(id)` (any project or synthetic program id), `update(params): Promise<Snapshot>`,
`getDefaultProjectForFile(file): Promise<Project | undefined>` (guaranteed after `openFiles`; synthetic programs are not considered),
`dispose()`, `isDisposed()`. Using a disposed snapshot throws `"Snapshot is disposed"`.

## `Project`

`id` (absolute tsconfig path for configured projects), `configFileName`, `currentDirectory`, `dirty` (files changed but
program not rebuilt), `parsedCommandLine`, `program`, `checker`, `languageService`.

## `Program`

| Method | Returns |
|---|---|
| `getSourceFile(file)` / `getSourceFileByPath(pathKey)` | `SourceFile \| undefined` (cached; same object on repeat calls) |
| `getRootFileNames()` (sync even in async) | the tsconfig's / program's root files |
| `getSourceFileNames()` | every file **including lib files** |
| `getCompilerOptions()`, `getProjectReferences()`, `getProject()`, `getConfigFileNames()`, `getConfigSourceFile(f)` | |
| `getSourceFileMetadata(file)` | `{ isDefaultLibrary, isFromExternalLibrary, packageJsonType, packageJsonDirectory, impliedNodeFormat }` |
| `isSourceFileDefaultLibrary(sf)`, `isSourceFileFromExternalLibrary(sf)` | `boolean` |
| `getSyntacticDiagnostics(file?)`, `getBindDiagnostics`, `getSemanticDiagnostics`, `getSuggestionDiagnostics`, `getDeclarationDiagnostics` | one file, an array of files, or all |
| `getProgramDiagnostics()`, `getGlobalDiagnostics()`, `getConfigFileParsingDiagnostics()` | |
| `getResolvedModule(file, name, mode)`, `getResolvedModuleFromModuleSpecifier(specNode, file?)`, `getModeForUsageLocation(file, specNode)`, `getResolvedTypeReferenceDirective*` | module resolution results (`resolvedFileName`, ...) |
| `emit(emitOnly?)` | writes through the snapshot's FS (host disk by default) -> `{ emitSkipped, diagnostics, emittedFiles, fileSystem? }` |
| `emitToString(emitOnly?)` | `{ emitSkipped, diagnostics, outputFiles: Map<path, { text, sourceFileName? }> }` |
| `getJavaScriptEmit(files)` / `getDeclarationEmit(files)` | same shape, ignores `noEmit` and friends |
| `getStatistics()` | node/identifier/symbol/type/instantiation counts |
| `dispose()` | for programs from `api.createProgram` |

`EmitOnly`: `All`, `OnlyJs`, `OnlyDts`.

## `Checker`

Array overloads (one round trip) are marked **[batch]**.

**Symbols:** `getSymbolAtLocation(node)` **[batch]**, `getSymbolAtPosition(file, pos)` **[batch]**, `getSymbolOfSourceFile(file)`
**[batch]**, `getSymbolOfDeclaration(decl): Symbol`, `getSymbolOfNode(node)`, `getMergedSymbol`, `getParentOfSymbol`,
`resolveName(name, meaning, location?: Node | { document, position }, excludeGlobals?)`, `getSymbolsInScope(location, meaning)`,
`getResolvedSymbol(identifier)`, `getAliasedSymbol(alias)` (alias only; throws otherwise), `getImmediateAliasedSymbol(alias)`,
`getExportSpecifierLocalTargetSymbol`, `getShorthandAssignmentValueSymbol`, `getPropertySymbolOfDestructuringAssignment`,
`getRootSymbols`, `getTargetSymbol`, `getExportSymbolOfSymbol`, `getSymbolsOfParameterPropertyDeclaration(param) -> { parameter, property }`,
`getExportsOfModule(sym)`, `getMemberInModuleExports(sym, name)`, `getAmbientModules()`, `getFullyQualifiedName(sym)`,
`isUnknownSymbol`, `isUndefinedSymbol`, `isArgumentsSymbol`, `isReadonlySymbol`, `getPropertiesOfType(t)`, `getPropertyOfType(t, name)`,
`getPrivateIdentifierPropertyOfType(t, "#x", location)`, `isValidPropertyAccess(node, name)`.

**Types** (all return `Type` unless noted): `getTypeOfSymbol` **[batch]**, `getDeclaredTypeOfSymbol`, `getNonMissingTypeOfSymbol`,
`getTypeOfSymbolAtLocation(sym, node)` (narrowed), `getTypeAtLocation(node)` **[batch]**, `getTypeAtPosition(file, pos)` **[batch]**
(`| undefined`), `getContextualType(expr)` / `getContextualTypeForArgumentAtIndex` / `getAwaitedType` (`| undefined`),
`getTypeFromTypeNode`, `getBaseTypeOfLiteralType`, `getWidenedType`, `getNonNullableType`, `getNullableType(t, flags)`,
`getApparentType`, `getReducedType`, `getBaseTypes(iface)`, `getTypeArguments(ref)`, `getConstraintOfTypeParameter`,
`getDefaultFromTypeParameter`, `getBaseConstraintOfType`, `getIndexInfosOfType`, `getIndexInfoOfType(t, IndexKind)`,
`getIndexTypeOfType(t, IndexKind)`, `getTypeOfPropertyOfType(t, name)` (`| undefined`), `getTypeOfAssignmentPattern`,
`isTypeAssignableTo(a, b)`, `isArrayType`, `isTupleType`, `isTupleTypeTarget`, `isArrayLikeType`, `isContextSensitive(node)`,
`isOptionalParameter(param)`, `isImplementationOfOverload(node)`, `getConstantValue(node)` (enum members).
Intrinsics: `getAnyType getStringType getNumberType getBooleanType getVoidType getUndefinedType getNullType getNeverType getUnknownType
getBigIntType getESSymbolType getNonPrimitiveType getTrueType getFalseType`, literals: `getStringLiteralType(v)`, `getNumberLiteralType(v)`,
`getBigIntLiteralType(v)`.

**Signatures:** `getSignaturesOfType(t, SignatureKind.Call | Construct)`, `getResolvedSignature(call)` (always a signature; check
`isUnknownSignature`), `getSignatureFromDeclaration(node)`, `getReturnTypeOfSignature`, `getRestTypeOfSignature`,
`getParameterType(sig, i)`, `getTypePredicateOfSignature`, `getTypeArgumentsForResolvedSignature`.

**To text / nodes:** `typeToString(t, enclosing?, TypeFormatFlags?)`, `signatureToString`, `symbolToString(sym, enclosing?, meaning?, SymbolFormatFlags?)`,
`typePredicateToString`, `typeToTypeNode(t, enclosing?, NodeBuilderFlags?)`, `signatureToSignatureDeclaration(sig, SyntaxKind, enclosing?, flags?)`,
`symbolToEntityName`, `symbolToExpression`, `symbolToParameterDeclaration`, `symbolToTypeParameterDeclarations`, `typeParameterToDeclaration`,
`indexInfoToIndexSignatureDeclaration`. The node results are synthetic: print with `api.printer.printNode`.

**Docs / refs:** `getReferencesToSymbolInFile(file, sym): NodeHandle[]`, `getDocumentationCommentOfSymbol`, `getJsDocTagsOfSymbol`
(`{ name, text? }[]`), `getJsxIntrinsicTagNamesAt`.

## `LanguageService` (`project.languageService`)

`getReferencedSymbolsForNode(node, position): { definition: NodeHandle; symbol?; references: NodeHandle[] }[]` (all files),
`getSignatureUsage(signatureDecl): { name: NodeHandle; call?: NodeHandle }[]`,
`getCompletionsAtPosition(file, pos, { triggerCharacter?, includeSymbol? }?): { isIncomplete, entries } | undefined`,
`getImportEditsForSymbols(file, symbols, { isValidTypeOnlyUseSite? }?): TextEdit[]` (`{ pos, end, newText }`),
`getImportAdderEdits(file, actions)`, `formatNodeForInsertion(node, file, position): string`.

## `Printer` (`api.printer`) and `EmitContext`

`printNode(node, options?)`, `printFile(sourceFile, options?)`, `createEmitContext()`. Options: `preserveSourceNewlines?`,
`neverAsciiEscape?`, `terminateUnterminatedLiterals?`, `emitContext?`. `EmitContext`: `setEmitFlags(node, EmitFlags)`, `getEmitFlags`,
`addSyntheticLeadingComment(node, kind, text, hasTrailingNewLine, hasLeadingNewLine)` (kind: `SyntaxKind.SingleLineCommentTrivia |
MultiLineCommentTrivia`), `setSyntheticLeadingComments`, `addSyntheticTrailingComment`, `setSyntheticTrailingComments`,
`suppressLeadingAndTrailingComments(node)`. Example: adding `"* hi "` as a multi-line leading comment prints `/** hi */ x`.

## `Symbol`

Fields: `id`, `name` (display; includes `#` of private names), `escapedName` (key in member/export tables), `flags: SymbolFlags`,
`checkFlags: CheckFlags`, `declarations: readonly NodeHandle<Declaration>[]`, `valueDeclaration`. Methods: `getParent()`,
`getMembers()` / `getExports()` (`ReadonlyMap<__String, Symbol>`, cached; a class's members include its type parameters),
`getExportSymbol()`, `getJsDocTags(checker)`, `getDocumentationComment(checker)`. Test kinds with masks:
`flags & SymbolFlags.Class | Function | Interface | TypeAlias | Alias | Variable | Method | Property | Optional | TypeParameter | Value | Type`.

## `Type` and subtypes

Every `Type`: `id`, `flags: TypeFlags`, and (async: Promise-returning) `getSymbol()`, `getAliasSymbol()`, `getAliasTypeArguments()`,
`getProperties()`, `getProperty(name)`, `getApparentProperties()`, `getApparentType()`, `getReducedType()`, `getCallSignatures()`,
`getConstructSignatures()`, `getNonNullableType()`, `getStringIndexType()`, `getNumberIndexType()`, `getIndexInfos()`, `getBaseTypes()`
(`undefined` unless class/interface). Synchronous narrowing guards: `isUnionType isIntersectionType isObjectType isIntrinsicType
isErrorType isLiteralType isStringLiteralType isNumberLiteralType isBigIntLiteralType isBooleanLiteralType isUniqueESSymbolType
isTypeReference isTupleType isTupleTypeTarget isIndexType isIndexedAccessType isConditionalType isSubstitutionType
isTemplateLiteralType isStringMappingType isTypeParameter isMappedType isClassOrInterface` (also free functions
`isUnionType(type)` ... from the API module).

| Narrowed | Extra members |
|---|---|
| `LiteralType` (+ String/Number/BigInt/Boolean) | `value` (bigint as `bigint`); `getFreshType()`, `getRegularType()` |
| `ObjectType` | `objectFlags: ObjectFlags` (only here) |
| `MappedType` | `getTypeParameter()`, `getConstraintType()`, `getNameType()`, `getTemplateType()` |
| `TypeReference` | `getTarget()`; type arguments via `checker.getTypeArguments(t)` |
| `InterfaceType` | `getTypeParameters()`, `getOuterTypeParameters()`, `getLocalTypeParameters()`, `getThisType()` |
| `TupleTypeReference` (`isTupleType`) / `TupleType` (`isTupleTypeTarget`) | target has `elementFlags`, `fixedLength`, `readonly`, `labeledElementDeclarations` |
| `UnionType` / `IntersectionType` | `getTypes()`; union also `getOrigin()` |
| `TypeParameter` | `isThisType?`, `getConstraint()`, `getDefault()` |
| `IndexType` / `StringMappingType` | `getTarget()` |
| `IndexedAccessType` | `getObjectType()`, `getIndexType()` |
| `ConditionalType` | `getRoot()`, `getCheckType()`, `getExtendsType()`, `getTrueType()`, `getFalseType()` |
| `TemplateLiteralType` | `texts`, `getTypes()` |
| `SubstitutionType` | `getBaseType()`, `getConstraint()` |
| `IntrinsicType` | `intrinsicName` (`"string"`, `"error"`, ...) |
| `UniqueESSymbolType` | `escapedName` |

## `Signature`

`id`, `declaration?: NodeHandle`, `getParameters()`, `getThisParameter()`, `getTypeParameters()`, `getTypeArguments()`, `getTarget()`,
`getReturnType()`, `getTypeParameterAtPosition(i)`, getters `hasRestParameter`, `isConstruct`, `isAbstract`.

## `NodeHandle<T>`

From `symbol.declarations`, references, `IndexInfo.declaration`, ... Fields: `kind` (filter before resolving), `index`,
`path` (`PathKey`, canonical), `sourceFileId`. `resolve(project?)` returns the node (async: Promise); it resolves in the project that
produced it unless you pass one.

## File systems (`typescript/fs`)

Request file systems go in `createSnapshot`/`update` `fileSystem`; entries are `[DocumentIdentifier, text]` tuples:

| Function | Meaning |
|---|---|
| `createFileSystem(files, { directories?, symlinks?, removedPaths? }?)` | Complete FS: unlisted files are absent (including lib files) |
| `createFileSystemWithLib(files, { defaultLibraryPath?, ... }?)` | Complete FS plus the compiler's lib directory, read-only |
| `createFileSystemLayer(files, opts?)` | Overrides listed files; everything else falls back to the base snapshot's FS or the host |
| `createFileSystemFromSnapshot(snapshot, fs?)` | Reuse another live snapshot's request FS without resending it |

`removedPaths` hides host or base files. Host-level callbacks are different: `new API({ fs: FileSystemCallbacks })` with
`readFile`, `fileExists`, `directoryExists`, `getAccessibleEntries`, `realpath`, `stat`, `writeFile`, `removeFile`; every one is
required, each may be a function or a `serverFS` sentinel (`serverFS.useOS` = let the server use the real disk, `identity` for
`realpath`, `fakeStat` for `stat`, `noop` for writes, `error`). Prefer request file systems.

## Diagnostics

`Diagnostic` (`typescript/proto`): `{ fileName?, pos, end, startPosition?: { line, character }, endPosition?, sourceLines?, code,
category: DiagnosticCategory, source? (code prefix, default "TS"), text, messageChain?, relatedInformation?, reportsUnnecessary?, reportsDeprecated? }`. Helpers from the API
module: `formatDiagnostics(diags, host)` (tsc plain), `formatDiagnosticsWithColorAndContext(diags, host)`, `flattenDiagnosticMessage`,
`sortAndDeduplicateDiagnostics`. A `Program` or the `API` is a valid host.

## Async specifics

- Everything that reaches the server returns a Promise; `snapshot.getProject*/getProgram`, `program.getRootFileNames/getCompilerOptions`,
  plain fields, `type.isXxx()` guards and AST access stay synchronous.
- Requests made in the same tick are coalesced into one `batchRequests` call (verified: N `getTypeAtLocation` in a `Promise.all` =
  1 request; awaited one by one = N). `using _ = api.batchContext()` queues requests until the block exits (one batch).
- Forgetting `await` on `resolve()`, `getSourceFile` or a checker call gives a Promise where you expect a value
  (`[object Promise]`, `undefined` property reads).

## Sync batching

Each sync server method has a `.gen` twin returning a request generator: `api.batch(checker.getTypeAtLocation.gen(n),
checker.getSymbolAtLocation.gen(n))` returns `[type, symbol]` from one round trip. `all(...)` and `defer(...)` (exported) compose
generators.

## Enums and helpers exported from the API module

`SymbolFlags TypeFlags ObjectFlags CheckFlags SignatureFlags SignatureKind ElementFlags IndexKind TypePredicateKind DiagnosticCategory
NodeBuilderFlags TypeFormatFlags SymbolFormatFlags EmitFlags EmitOnly ModifierFlags ModuleKind ModuleResolutionKind ModuleDetectionKind
JsxEmit ScriptKind ScriptTarget NewLineKind CompletionItemKind SymbolOwnerKind`, plus `documentURIToFileName`, `fileNameToDocumentURI`,
`isRemoteNode(node)`, `getSymbol(node)`. Members are listed in `node_modules/typescript/enums/<name>.d.ts`; values are numeric and may
change between releases, so refer to them by name.

## LSP, transports, WebAssembly

- `API.fromLSPConnection({ pipe })` attaches to a running language server (VS Code: the `typescript/vscode` extension API's
  `initializeAPIConnection()` gives the pipe). Use `getCurrentLanguageServerSnapshot()` to see the editor's state.
- `typescript/sync/transport` / `async/transport` let you supply your own transport (`new API({ transport })`).
- `typescript/wasm` (marked experimental) runs the compiler as an in-process WASI reactor: `instantiateWasm` / `instantiateWasmSync` +
  `WasmTransport`.
- A `BuildOrchestrator` class (`tsc -b` style builds) is exported, but 7.1.1-rc's typings expose no way to create one; run `tsc -b`.
