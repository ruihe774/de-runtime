# AST reference: `typescript/ast` (v7.1.1-rc)

Contents: node basics · SourceFile · property conventions · traversal · guards · positions and text · tokens/scanner ·
JSDoc · factory/visitor/clone · utilities · enums · differences from 7.0 · differences from the old AST.

Authoritative types: `node_modules/typescript/dist/ast/ast.d.ts` (core), `ast.generated.d.ts` (one interface per node kind).
Full lists of `create*` signatures and `is*` guards: `ast-factory-and-guards-index.md`.

## Node basics

Parsed nodes (from `program.getSourceFile`, `api.createSourceFile`, checker results) are *remote nodes* decoded lazily from a binary
buffer. They are **immutable** (assigning throws `Cannot set property ... which has only a getter`), have `parent` pointers, and
expose children as getters. Factory-built nodes are plain objects ("synthesized"): `pos`/`end` are `-1`, no `parent`.
`isRemoteNode(node)` (from the API module) tells them apart.

```ts
interface Node extends ReadonlyTextRange {               // pos, end
  readonly kind: SyntaxKind;
  readonly flags: NodeFlags;
  readonly parent: Node;
  readonly jsDoc?: readonly JSDoc[];
  forEachChild<T>(visitor: (node: Node) => T, visitArray?: (nodes: NodeArray<Node>) => T): T | undefined;
  childrenIter(): Generator<Node>;                       // direct children, source order
  getSourceFile(): SourceFile;
  getStart(sourceFile?, includeJsDocComment?): number;  // first real token
  getFullStart(): number;  getEnd(): number;  getWidth(sf?): number;  getFullWidth(): number;  getLeadingTriviaWidth(sf?): number;
  getFullText(sf?): string;  getText(sf?): string;
  getChildCount(sf?): number;  getChildAt(i, sf?): Node;  getChildren(sf?): readonly Node[];   // token-level children (incl. SyntaxList)
  getFirstToken(sf?): Node | undefined;  getLastToken(sf?): Node | undefined;
  getModifiers(): readonly Modifier[] | undefined;      // without decorators
}
```

## SourceFile

`statements`, `endOfFileToken`, `text`, `originalText` (pre content-mapper text), `fileName: RootedFilePath`, `path: PathKey`
(canonical; may be lower-cased), `languageVariant`, `scriptKind`, `isDeclarationFile`, `referencedFiles` / `typeReferenceDirectives` /
`libReferenceDirectives` (`{ pos, end, fileName, resolutionMode, preserve }`), `imports` (module specifier nodes), `moduleAugmentations`,
`ambientModuleNames`, `externalModuleIndicator` (`undefined` => script), `spanMap` / `contentMapper` (files produced by content
mappers, e.g. `.vue`), `getLineStarts()`, `getLineAndCharacterOfPosition(pos)` (0-based), `getPositionOfLineAndCharacter(line, ch)`.

## Property conventions

- `Identifier.text` is the name (no `escapedText`, no `idText()`). Literals have `.text` and `.tokenFlags`; template parts also
  `.rawText`/`.templateFlags`.
- Optional children are `undefined` when absent.
- **Modifiers:** `node.modifiers?: NodeArray<ModifierLike>` and the precomputed `node.modifierFlags & ModifierFlags.Export` (also
  `Default Static Async Private Protected Public Readonly Abstract Const Ambient Override`). `getCombinedModifierFlags(decl)` adds the
  flags inherited from enclosing declarations; `canHaveModifiers(node)` / `canHaveDecorators(node)` guard.
- `VariableDeclarationList.flags & NodeFlags.Const | Let | Using | AwaitUsing` distinguishes `const`/`let`/`var`;
  `getCombinedNodeFlags(node)` reads them from a declaration.
- **Heritage clauses:** `heritageClauses[i].token` is `ExtendsKeyword | ImplementsKeyword`; `.types` are `HeritageClauseElement`s:
  class `extends` -> `ExpressionWithTypeArguments` (`expression`, `typeArguments`); interface `extends` and class `implements` ->
  `TypeReference` (`typeName`, `typeArguments`). Verified on 7.1.1-rc; 7.0 used `ExpressionWithTypeArguments` everywhere.
- Imports: `importClause.name` (default), `importClause.namedBindings` (`NamedImports` with `ImportSpecifier { propertyName?, name,
  isTypeOnly }` or `NamespaceImport`); `import type` is `importClause.phaseModifier === SyntaxKind.TypeKeyword`.
  `isTypeOnlyImportOrExportDeclaration(node)` covers all forms.
- `PropertySignatureDeclaration` (interface/type literal member) vs `PropertyDeclaration` (class); `MethodSignatureDeclaration` vs
  `MethodDeclaration`. Branded refinements: `OptionalChain`, `ParameterPropertyDeclaration`, `AutoAccessorPropertyDeclaration` with guards.

## Traversal

- `node.forEachChild(cb, cbArray?)`: direct children; a truthy return stops the walk and is returned. No free `forEachChild`.
- `for (const child of node.childrenIter())` for generator-style walks.
- `findAncestor(node, predicate)` (predicate may return `"quit"`); parent walk: `for (let n = node; n; n = n.parent)`.
- Tokens: `getTokenAtPosition(sf, pos)`, `getTouchingToken`, `getTouchingPropertyName`, `findPrecedingToken`,
  `findNextToken(prev, parent, sf)`, `getChildren(node, sf)`, `getFirstToken`, `getLastToken`. Innermost node at a position:
  `getTokenAtPosition`, then walk `parent`.

## Guards

`isXxx(node)` for every node kind (`isIdentifier`, `isCallExpression`, `isImportDeclaration`, ...), category guards
(`isExpression`, `isStatement`, `isTypeNode`, `isLeftHandSideExpression`, `isFunctionLike`, `isClassElement`, `isTypeElement`,
`isDeclarationStatement`, `isIterationStatement`, `isOptionalChain`, `isPartOfTypeNode`, `isHeritageClauseElement`, ...), and
`tryCast(value, guard)` / `cast(value, guard)`. Removed from the public typings in 7.1: `isOuterExpression`,
`skipOuterExpressions` (`skipPartiallyEmittedExpressions` remains).

## Positions and text

UTF-16 offsets into `sourceFile.text`. `node.pos` includes leading trivia; `node.getStart(sf)` is the first token
(`getStart(sf, true)` includes JSDoc); `text.slice(node.getStart(), node.end) === node.getText()`. Lines/characters are 0-based.
`getTokenPosOfNode` is no longer exported in the typings: use `getStart`.

## Tokens and the scanner

`createScanner(skipTrivia, languageVariant?, text?, start?, length?)` -> `Scanner` (`scan()`, `getToken()`, `getTokenStart()`,
`getTokenEnd()`, `getTokenText()`, `getTokenValue()`, `lookAhead`, `tryScan`, `reScan*`, ...). Helpers: `tokenToString`,
`stringToToken`, `identifierToKeywordKind(id)`, `skipTrivia`, `getLeadingCommentRanges(text, pos)` / `getTrailingCommentRanges`
(`{ pos, end, kind, hasTrailingNewLine }[]`), `forEach*/reduceEach*CommentRange`, `isIdentifierStart/Part/Text`,
`computeLineStarts`, `isLineBreak`, `isWhiteSpaceLike`, `getShebang`, `textToKeywordObj`.

## JSDoc

`node.jsDoc` (`JSDoc` nodes with `.comment`, `.tags`), `getJSDocTags(node)` (includes parent tags), `getAllJSDocTags(node, guard)`,
`getAllJSDocTagsOfKind(node, kind)`, `getJSDocParameterTags(param)`, `getJSDocTypeParameterTags(tp)`, `getJSDocCommentsAndTags(node)`,
`getTextOfJSDocComment(comment)` (comments are `NodeArray<JSDocComment>`). For a symbol's merged docs use the checker.

## Factory, visitor, clone

- **Factory**: `import { factory } from "typescript/ast"` (`factory.createIdentifier`) or plain functions from `typescript/ast/factory`.
  Positional, exhaustive parameters; literals need `TokenFlags`; `createCallExpression`/`createPropertyAccessExpression`/
  `createElementAccessExpression`/`createNonNullExpression` take a trailing `NodeFlags`; tokens via `createToken(SyntaxKind.X)`,
  keyword types via `createKeywordTypeNode(SyntaxKind.StringKeyword)`; `updateXxx(node, ...)` keeps identity when nothing changed;
  `createNodeArray`, `cloneNode` (shallow). `setOriginalNode` / `getOriginalNode` track provenance (update and clone set it).
- **Visitor**: `type Visitor = (node: Node) => Node | undefined`; `visitEachChild(node, visitor)` (same object if unchanged),
  `visitNode(node, visitor, test?)`, `visitNodes(array, visitor)`, `visitNodesArray`. Returning `undefined` for an array element
  drops it. No transformation context, no `ts.transform`.
- **Clone**: `getSynthesizedDeepClone(node)` / `getSynthesizedDeepClones(nodes)`: deep synthesized copy that keeps text ranges and sets
  parents (use it to move parsed subtrees into new trees).
- **Print**: `api.printer.printNode(node)` / `printFile(sf)` (see api-reference).

## Utilities

`formatSyntaxKind(kind)`, `escapeLeadingUnderscores`, `unescapeLeadingUnderscores`, `symbolName(sym)`, `hasExpression`,
`hasInitializer`, `hasRestParameter`, `isExternalModule(sf)`, `isExternalModuleNameRelative(name)`, `getNameOfDeclaration(decl)`,
`modifierToFlag(kind)`, `tryGetAmbientModuleNameFromSymbolName`, `cloneSourceFileData`, `SpanMap` (content-mapper position mapping).
Path brand types: `RootedPath`, `RootedFilePath`, `RootedDirectoryPath`, `PathKey` (helpers in `typescript/path`).

## Enums

`SyntaxKind`, `NodeFlags`, `ModifierFlags`, `TokenFlags`, `ScriptTarget`, `ScriptKind`, `LanguageVariant`, `CharacterCodes`,
`InternalSymbolName`, `RegularExpressionFlags`, `CommentDirectiveType`, `DiagnosticDirectivePolicy`, `SpanMap*`. Members:
`node_modules/typescript/enums/<name>.d.ts`. `SyntaxKind[kind]` may print an alias (`FirstStatement`): display with `formatSyntaxKind`.

## Differences from 7.0 (`typescript/unstable/ast`)

| 7.0 | 7.1 |
|---|---|
| `typescript/unstable/ast`, `.../ast/factory` | `typescript/ast`, `typescript/ast/factory`; also `factory` namespace from `typescript/ast` |
| `HeritageClause.types: ExpressionWithTypeArguments[]` | `HeritageClauseElement[]`: `TypeReference` for interface `extends` / `implements` |
| `getTokenPosOfNode(node, sf)` | `node.getStart(sf)` |
| `isOuterExpression`, `skipOuterExpressions` | not in the typings |
| `Path` type | `PathKey` (canonical) + `RootedFilePath` etc. |
| `jsDoc?: Node[]` | `jsDoc?: JSDoc[]` |
| — | `childrenIter`, `getChildren`/`getChildAt`/`getChildCount`, `getFirstToken`/`getLastToken`, `getModifiers`, `findAncestor`, `getCombinedModifierFlags`, `getCombinedNodeFlags`, `getNameOfDeclaration`, chain/type-only guards |
| `createDefaultClause(expression, statements)` | `createDefaultClause(statements)` |
| `createModuleDeclaration(mods, keyword, name, body?)` | `createModuleDeclaration(mods, keyword, name, attributes?, body?)` |
| `createFunctionTypeNode(tps, params, type?)`, `createConstructorTypeNode(..., type?)` | `type` is required |
| `createHeritageClause(token, ExpressionWithTypeArguments[])` | `createHeritageClause(token, HeritageClauseElement[])` |
| printing via `project.emitter.printNode` | `api.printer.printNode` / `printFile` |

## Differences from the old (Strada) AST

| Old | 7.1 |
|---|---|
| `ts.forEachChild(node, cb)` | `node.forEachChild(cb)` |
| `ts.factory.createX(...)` | `factory.createX(...)` from `typescript/ast`; positional, every parameter |
| `identifier.escapedText`, `ts.idText` | `identifier.text` |
| `ts.visitEachChild(node, visitor, context)` | `visitEachChild(node, visitor)` |
| `ts.transform`, custom transformers | none; visit + print, or text edits |
| `ts.createPrinter().printNode(hint, node, sf)` | `api.printer.printNode(node)`, `printFile(sf)` |
| `ts.createSourceFile(name, text, target)` | `api.createSourceFile(name, text, { scriptKind })` (needs an `API` instance) |
| mutable nodes, `setTextRange`, `addSyntheticLeadingComment(node, ...)` | immutable; `EmitContext` from `api.printer.createEmitContext()` for synthetic comments/emit flags |
| JSDoc `comment: string` | `NodeArray<JSDocComment>`; `getTextOfJSDocComment` |
