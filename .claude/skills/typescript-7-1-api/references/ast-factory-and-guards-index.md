# AST factory and guard index (generated from typescript@7.1.1-rc `dist/ast/*.d.ts`)

Look up exact `create*` parameter lists and the full set of `is*` guards here instead of guessing.
Regenerate with `scripts/gen-factory-index.mjs` when the installed version differs.

Contents: factory helpers · create* signatures · update* names · generated is* guards · hand-written guards

## Factory helpers (`typescript/ast/factory`, also `factory.*` from `typescript/ast`)

```ts
cloneNode<T extends Node>(node: T): T
```

## create* signatures (197)

All parameters are positional; pass `undefined` for absent optional children. Parameters marked `?` may be omitted only at the end.

```ts
createNodeArray<T extends Node>(elements: readonly T[], pos?: number, end?: number): NodeArray<T>
createToken<TKind extends TokenSyntaxKind>(kind: TKind): Token<TKind>
createIdentifier(text: string): Identifier
createPrivateIdentifier(text: string): PrivateIdentifier
createQualifiedName(left: EntityName, right: MemberName): QualifiedName
createComputedPropertyName(expression: Expression): ComputedPropertyName
createDecorator(expression: LeftHandSideExpression): Decorator
createEmptyStatement(): EmptyStatement
createIfStatement(expression: Expression, thenStatement: Statement, elseStatement?: Statement): IfStatement
createDoStatement(statement: Statement, expression: Expression): DoStatement
createWhileStatement(expression: Expression, statement: Statement): WhileStatement
createForStatement(initializer: ForInitializer | undefined, condition: Expression | undefined, incrementor: Expression | undefined, statement: Statement): ForStatement
createBreakStatement(label?: Identifier): BreakStatement
createContinueStatement(label?: Identifier): ContinueStatement
createReturnStatement(expression?: Expression): ReturnStatement
createWithStatement(expression: Expression, statement: Statement): WithStatement
createSwitchStatement(expression: Expression, caseBlock: CaseBlock): SwitchStatement
createCaseBlock(clauses: readonly CaseOrDefaultClause[]): CaseBlock
createCaseClause(expression: Expression, statements: readonly Statement[]): CaseClause
createDefaultClause(statements: readonly Statement[]): DefaultClause
createThrowStatement(expression: Expression): ThrowStatement
createTryStatement(tryBlock: Block, catchClause?: CatchClause, finallyBlock?: Block): TryStatement
createCatchClause(variableDeclaration: VariableDeclaration | undefined, block: Block): CatchClause
createDebuggerStatement(): DebuggerStatement
createLabeledStatement(label: Identifier, statement: Statement): LabeledStatement
createExpressionStatement(expression: Expression): ExpressionStatement
createBlock(statements: readonly Statement[], multiLine?: boolean): Block
createVariableStatement(modifiers: readonly ModifierLike[] | undefined, declarationList: VariableDeclarationList): VariableStatement
createVariableDeclaration(name: BindingName, exclamationToken?: ExclamationToken, type?: TypeNode, initializer?: Expression): VariableDeclaration
createVariableDeclarationList(declarations: readonly VariableDeclaration[], flags: NodeFlags): VariableDeclarationList
createParameterDeclaration(modifiers: readonly ModifierLike[] | undefined, dotDotDotToken: DotDotDotToken | undefined, name: BindingName, questionToken?: QuestionToken, type?: TypeNode, initializer?: Expression): ParameterDeclaration
createBindingElement(dotDotDotToken?: DotDotDotToken, propertyName?: PropertyName, name?: BindingName, initializer?: Expression): BindingElement
createMissingDeclaration(modifiers?: readonly ModifierLike[]): MissingDeclaration
createFunctionDeclaration(modifiers: readonly ModifierLike[] | undefined, asteriskToken: AsteriskToken | undefined, name: Identifier | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode, body?: FunctionBody): FunctionDeclaration
createClassDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, heritageClauses: readonly HeritageClause[] | undefined, members: readonly ClassElement[]): ClassDeclaration
createClassExpression(modifiers: readonly ModifierLike[] | undefined, name: Identifier | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, heritageClauses: readonly HeritageClause[] | undefined, members: readonly ClassElement[]): ClassExpression
createHeritageClause(token: SyntaxKind.ExtendsKeyword | SyntaxKind.ImplementsKeyword, types: readonly HeritageClauseElement[]): HeritageClause
createInterfaceDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier, typeParameters: readonly TypeParameterDeclaration[] | undefined, heritageClauses: readonly HeritageClause[] | undefined, members: readonly TypeElement[]): InterfaceDeclaration
createTypeAliasDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier, typeParameters: readonly TypeParameterDeclaration[] | undefined, type: TypeNode): TypeAliasDeclaration
createEnumMember(name: PropertyName, initializer?: Expression): EnumMember
createEnumDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier, members: readonly EnumMember[]): EnumDeclaration
createModuleBlock(statements: readonly Statement[]): ModuleBlock
createNotEmittedStatement(): NotEmittedStatement
createNotEmittedTypeElement(): NotEmittedTypeElement
createImportDeclaration(modifiers: readonly ModifierLike[] | undefined, importClause: ImportClause | undefined, moduleSpecifier: Expression, attributes?: ImportAttributes): ImportDeclaration
createExternalModuleReference(expression: Expression): ExternalModuleReference
createNamespaceImport(name: Identifier): NamespaceImport
createNamedImports(elements: readonly ImportSpecifier[]): NamedImports
createExportAssignment(modifiers: readonly ModifierLike[] | undefined, isExportEquals: boolean | undefined, type: TypeNode | undefined, expression: Expression): ExportAssignment
createNamespaceExportDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier): NamespaceExportDeclaration
createNamespaceExport(name: ModuleExportName): NamespaceExport
createNamedExports(elements: readonly ExportSpecifier[]): NamedExports
createExportSpecifier(isTypeOnly: boolean | undefined, propertyName: ModuleExportName | undefined, name: ModuleExportName): ExportSpecifier
createCallSignatureDeclaration(typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode): CallSignatureDeclaration
createConstructSignatureDeclaration(typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode): ConstructSignatureDeclaration
createConstructorDeclaration(modifiers: readonly ModifierLike[] | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode, body?: FunctionBody): ConstructorDeclaration
createGetAccessorDeclaration(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode, body?: FunctionBody): GetAccessorDeclaration
createSetAccessorDeclaration(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode, body?: FunctionBody): SetAccessorDeclaration
createIndexSignatureDeclaration(modifiers: readonly ModifierLike[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode): IndexSignatureDeclaration
createMethodSignatureDeclaration(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, postfixToken: QuestionToken | ExclamationToken | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode): MethodSignatureDeclaration
createMethodDeclaration(modifiers: readonly ModifierLike[] | undefined, asteriskToken: AsteriskToken | undefined, name: PropertyName, postfixToken: QuestionToken | ExclamationToken | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type?: TypeNode, body?: FunctionBody): MethodDeclaration
createPropertySignatureDeclaration(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, postfixToken?: QuestionToken | ExclamationToken, type?: TypeNode, initializer?: Expression): PropertySignatureDeclaration
createPropertyDeclaration(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, postfixToken?: QuestionToken | ExclamationToken, type?: TypeNode, initializer?: Expression): PropertyDeclaration
createSemicolonClassElement(): SemicolonClassElement
createClassStaticBlockDeclaration(modifiers: readonly ModifierLike[] | undefined, body: Block): ClassStaticBlockDeclaration
createOmittedExpression(): OmittedExpression
createKeywordExpression<TKind extends KeywordExpressionSyntaxKind>(kind: TKind): KeywordExpression<TKind>
createStringLiteral(text: string, tokenFlags: TokenFlags): StringLiteral
createNumericLiteral(text: string, tokenFlags: TokenFlags): NumericLiteral
createBigIntLiteral(text: string, tokenFlags: TokenFlags): BigIntLiteral
createRegularExpressionLiteral(text: string, tokenFlags: TokenFlags): RegularExpressionLiteral
createNoSubstitutionTemplateLiteral(text: string, templateFlags: TokenFlags): NoSubstitutionTemplateLiteral
createBinaryExpression(modifiers: readonly ModifierLike[] | undefined, left: Expression, type: TypeNode | undefined, operatorToken: BinaryOperatorToken, right: Expression): BinaryExpression
createPrefixUnaryExpression(operator: SyntaxKind.PlusToken | SyntaxKind.MinusToken | SyntaxKind.TildeToken | SyntaxKind.ExclamationToken | SyntaxKind.PlusPlusToken | SyntaxKind.MinusMinusToken, operand: Expression): PrefixUnaryExpression
createPostfixUnaryExpression(operand: Expression, operator: SyntaxKind.PlusPlusToken | SyntaxKind.MinusMinusToken): PostfixUnaryExpression
createYieldExpression(asteriskToken?: AsteriskToken, expression?: Expression): YieldExpression
createArrowFunction(modifiers: readonly ModifierLike[] | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type: TypeNode | undefined, equalsGreaterThanToken: EqualsGreaterThanToken | undefined, body: ConciseBody): ArrowFunction
createFunctionExpression(modifiers: readonly ModifierLike[] | undefined, asteriskToken: AsteriskToken | undefined, name: Identifier | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type: TypeNode | undefined, body: FunctionBody): FunctionExpression
createAsExpression(expression: Expression, type: TypeNode): AsExpression
createSatisfiesExpression(expression: Expression, type: TypeNode): SatisfiesExpression
createConditionalExpression(condition: Expression, questionToken: QuestionToken, whenTrue: Expression, colonToken: ColonToken, whenFalse: Expression): ConditionalExpression
createPropertyAccessExpression(expression: Expression, questionDotToken: QuestionDotToken | undefined, name: MemberName, flags: NodeFlags): PropertyAccessExpression
createElementAccessExpression(expression: Expression, questionDotToken: QuestionDotToken | undefined, argumentExpression: Expression, flags: NodeFlags): ElementAccessExpression
createCallExpression(expression: Expression, questionDotToken: QuestionDotToken | undefined, typeArguments: readonly TypeNode[] | undefined, arguments_: readonly Expression[], flags: NodeFlags): CallExpression
createNewExpression(expression: Expression, typeArguments?: readonly TypeNode[], arguments_?: readonly Expression[]): NewExpression
createMetaProperty(keywordToken: SyntaxKind.ImportKeyword | SyntaxKind.NewKeyword, name: Identifier): MetaProperty
createNonNullExpression(expression: Expression, flags: NodeFlags): NonNullExpression
createSpreadElement(expression: Expression): SpreadElement
createTemplateExpression(head: TemplateHead, templateSpans: readonly TemplateSpan[]): TemplateExpression
createTemplateSpan(expression: Expression, literal: TemplateMiddleOrTail): TemplateSpan
createTaggedTemplateExpression(tag: Expression, questionDotToken: QuestionDotToken | undefined, typeArguments: readonly TypeNode[] | undefined, template: TemplateLiteral, flags: NodeFlags): TaggedTemplateExpression
createParenthesizedExpression(expression: Expression): ParenthesizedExpression
createArrayLiteralExpression(elements: readonly Expression[], multiLine?: boolean): ArrayLiteralExpression
createObjectLiteralExpression(properties: readonly ObjectLiteralElementLike[], multiLine?: boolean): ObjectLiteralExpression
createSpreadAssignment(expression: Expression): SpreadAssignment
createPropertyAssignment(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, postfixToken: QuestionToken | ExclamationToken | undefined, type: TypeNode | undefined, initializer: Expression): PropertyAssignment
createShorthandPropertyAssignment(modifiers: readonly ModifierLike[] | undefined, name: PropertyName, postfixToken?: QuestionToken | ExclamationToken, type?: TypeNode, equalsToken?: EqualsToken, objectAssignmentInitializer?: Expression): ShorthandPropertyAssignment
createDeleteExpression(expression: Expression): DeleteExpression
createTypeOfExpression(expression: Expression): TypeOfExpression
createVoidExpression(expression: Expression): VoidExpression
createAwaitExpression(expression: Expression): AwaitExpression
createTypeAssertion(type: TypeNode, expression: Expression): TypeAssertion
createKeywordTypeNode<TKind extends KeywordTypeSyntaxKind>(kind: TKind): KeywordTypeNode<TKind>
createUnionTypeNode(types: readonly TypeNode[]): UnionTypeNode
createIntersectionTypeNode(types: readonly TypeNode[]): IntersectionTypeNode
createConditionalTypeNode(checkType: TypeNode, extendsType: TypeNode, trueType: TypeNode, falseType: TypeNode): ConditionalTypeNode
createTypeOperatorNode(operator: SyntaxKind.KeyOfKeyword | SyntaxKind.ReadonlyKeyword | SyntaxKind.UniqueKeyword, type: TypeNode): TypeOperatorNode
createInferTypeNode(typeParameter: TypeParameterDeclaration): InferTypeNode
createArrayTypeNode(elementType: TypeNode): ArrayTypeNode
createIndexedAccessTypeNode(objectType: TypeNode, indexType: TypeNode): IndexedAccessTypeNode
createTypeReferenceNode(typeName: EntityName, typeArguments?: readonly TypeNode[]): TypeReferenceNode
createExpressionWithTypeArguments(expression: Expression, typeArguments?: readonly TypeNode[]): ExpressionWithTypeArguments
createLiteralTypeNode(literal: Node): LiteralTypeNode
createThisTypeNode(): ThisTypeNode
createTypePredicateNode(assertsModifier: AssertsKeyword | undefined, parameterName: TypePredicateParameterName, type?: TypeNode): TypePredicateNode
createImportAttribute(name: ImportAttributeName, value: Expression): ImportAttribute
createImportAttributes(token: SyntaxKind.WithKeyword | SyntaxKind.AssertKeyword, attributes: readonly ImportAttribute[], multiLine?: boolean): ImportAttributes
createTypeQueryNode(exprName: EntityName, typeArguments?: readonly TypeNode[]): TypeQueryNode
createMappedTypeNode(readonlyToken: ReadonlyKeyword | PlusToken | MinusToken | undefined, typeParameter: TypeParameterDeclaration, nameType?: TypeNode, questionToken?: QuestionToken | PlusToken | MinusToken, type?: TypeNode, members?: readonly TypeElement[]): MappedTypeNode
createTypeLiteralNode(members: readonly TypeElement[]): TypeLiteralNode
createTupleTypeNode(elements: readonly TypeNode[]): TupleTypeNode
createNamedTupleMember(dotDotDotToken: DotDotDotToken | undefined, name: Identifier, questionToken: QuestionToken | undefined, type: TypeNode): NamedTupleMember
createOptionalTypeNode(type: TypeNode): OptionalTypeNode
createRestTypeNode(type: TypeNode): RestTypeNode
createParenthesizedTypeNode(type: TypeNode): ParenthesizedTypeNode
createFunctionTypeNode(typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type: TypeNode): FunctionTypeNode
createConstructorTypeNode(modifiers: readonly ModifierLike[] | undefined, typeParameters: readonly TypeParameterDeclaration[] | undefined, parameters: readonly ParameterDeclaration[], type: TypeNode): ConstructorTypeNode
createTemplateHead(text: string, rawText: string, templateFlags: TokenFlags): TemplateHead
createTemplateMiddle(text: string, rawText: string, templateFlags: TokenFlags): TemplateMiddle
createTemplateTail(text: string, rawText: string, templateFlags: TokenFlags): TemplateTail
createTemplateLiteralTypeNode(head: TemplateHead, templateSpans: readonly TemplateLiteralTypeSpan[]): TemplateLiteralTypeNode
createTemplateLiteralTypeSpan(type: TypeNode, literal: TemplateMiddleOrTail): TemplateLiteralTypeSpan
createSyntheticExpression(type: any, isSpread?: boolean, tupleNameSource?: Node): SyntheticExpression
createPartiallyEmittedExpression(expression: Expression): PartiallyEmittedExpression
createJsxElement(openingElement: JsxOpeningElement, children: readonly JsxChild[], closingElement: JsxClosingElement): JsxElement
createJsxAttributes(properties: readonly JsxAttributeLike[]): JsxAttributes
createJsxNamespacedName(namespace: Identifier, name: Identifier): JsxNamespacedName
createJsxOpeningElement(tagName: JsxTagNameExpression, typeArguments: readonly TypeNode[] | undefined, attributes: JsxAttributes): JsxOpeningElement
createJsxSelfClosingElement(tagName: JsxTagNameExpression, typeArguments: readonly TypeNode[] | undefined, attributes: JsxAttributes): JsxSelfClosingElement
createJsxFragment(openingFragment: JsxOpeningFragment, children: readonly JsxChild[], closingFragment: JsxClosingFragment): JsxFragment
createJsxOpeningFragment(): JsxOpeningFragment
createJsxClosingFragment(): JsxClosingFragment
createJsxAttribute(name: JsxAttributeName, initializer?: JsxAttributeValue): JsxAttribute
createJsxSpreadAttribute(expression: Expression): JsxSpreadAttribute
createJsxClosingElement(tagName: JsxTagNameExpression): JsxClosingElement
createJsxExpression(dotDotDotToken?: DotDotDotToken, expression?: Expression): JsxExpression
createJsxText(text: string, containsOnlyTriviaWhiteSpaces?: boolean): JsxText
createSyntaxList(children: readonly Node[]): SyntaxList
createJSDoc(comment: readonly JSDocComment[], tags?: readonly JSDocTag[]): JSDoc
createJSDocTypeExpression(type: TypeNode): JSDocTypeExpression
createJSDocNonNullableType(type: TypeNode): JSDocNonNullableType
createJSDocNullableType(type: TypeNode): JSDocNullableType
createJSDocAllType(): JSDocAllType
createJSDocVariadicType(type: TypeNode): JSDocVariadicType
createJSDocOptionalType(type: TypeNode): JSDocOptionalType
createJSDocTypeTag(tagName: Identifier, typeExpression: Node, comment?: readonly JSDocComment[]): JSDocTypeTag
createJSDocUnknownTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocUnknownTag
createJSDocTemplateTag(tagName: Identifier, constraint: Node | undefined, typeParameters: readonly TypeParameterDeclaration[], comment?: readonly JSDocComment[]): JSDocTemplateTag
createJSDocReturnTag(tagName: Identifier, typeExpression?: TypeNode, comment?: readonly JSDocComment[]): JSDocReturnTag
createJSDocPublicTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocPublicTag
createJSDocPrivateTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocPrivateTag
createJSDocProtectedTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocProtectedTag
createJSDocReadonlyTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocReadonlyTag
createJSDocOverrideTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocOverrideTag
createJSDocDeprecatedTag(tagName: Identifier, comment?: readonly JSDocComment[]): JSDocDeprecatedTag
createJSDocSeeTag(tagName: Identifier, nameExpression?: TypeNode, comment?: readonly JSDocComment[]): JSDocSeeTag
createJSDocImplementsTag(tagName: Identifier, className: TypeReferenceNode, comment?: readonly JSDocComment[]): JSDocImplementsTag
createJSDocAugmentsTag(tagName: Identifier, className: TypeReferenceNode, comment?: readonly JSDocComment[]): JSDocAugmentsTag
createJSDocSatisfiesTag(tagName: Identifier, typeExpression: TypeNode, comment?: readonly JSDocComment[]): JSDocSatisfiesTag
createJSDocThrowsTag(tagName: Identifier, typeExpression?: TypeNode, comment?: readonly JSDocComment[]): JSDocThrowsTag
createJSDocThisTag(tagName: Identifier, typeExpression: TypeNode, comment?: readonly JSDocComment[]): JSDocThisTag
createJSDocImportTag(tagName: Identifier, importClause: ImportClause | undefined, moduleSpecifier: Expression, attributes?: ImportAttributes, comment?: readonly JSDocComment[]): JSDocImportTag
createJSDocCallbackTag(tagName: Identifier, typeExpression: TypeNode, name?: JSDocFullName, comment?: readonly JSDocComment[]): JSDocCallbackTag
createJSDocOverloadTag(tagName: Identifier, typeExpression: TypeNode, comment?: readonly JSDocComment[]): JSDocOverloadTag
createJSDocTypedefTag(tagName: Identifier, typeExpression?: JSDocTypeExpression | JSDocTypeLiteral, name?: JSDocFullName, comment?: readonly JSDocComment[]): JSDocTypedefTag
createJSDocSignature(typeParameters: readonly JSDocTemplateTag[] | undefined, parameters: readonly (JSDocParameterTag | JSDocThisTag)[], type?: JSDocReturnTag): JSDocSignature
createJSDocNameReference(name: EntityName): JSDocNameReference
createModuleDeclaration(modifiers: readonly ModifierLike[] | undefined, keyword: SyntaxKind.ModuleKeyword | SyntaxKind.NamespaceKeyword, name: ModuleName, attributes?: TypeLiteralNode, body?: ModuleBody): ModuleDeclaration
createImportEqualsDeclaration(modifiers: readonly ModifierLike[] | undefined, isTypeOnly: boolean | undefined, name: Identifier, moduleReference: ModuleReference): ImportEqualsDeclaration
createExportDeclaration(modifiers?: readonly ModifierLike[], isTypeOnly?: boolean, exportClause?: NamedExportBindings, moduleSpecifier?: Expression, attributes?: ImportAttributes): ExportDeclaration
createImportTypeNode(isTypeOf: boolean | undefined, argument: TypeNode, attributes?: ImportAttributes, qualifier?: EntityName, typeArguments?: readonly TypeNode[]): ImportTypeNode
createImportClause(phaseModifier?: ImportPhaseModifierSyntaxKind, name?: Identifier, namedBindings?: NamedImportBindings): ImportClause
createImportSpecifier(isTypeOnly: boolean | undefined, propertyName: ModuleExportName | undefined, name: Identifier): ImportSpecifier
createJSDocText(text: string): JSDocText
createJSDocLink(name: EntityName | undefined, text: string): JSDocLink
createJSDocLinkPlain(name: EntityName | undefined, text: string): JSDocLinkPlain
createJSDocLinkCode(name: EntityName | undefined, text: string): JSDocLinkCode
createTypeParameterDeclaration(modifiers: readonly ModifierLike[] | undefined, name: Identifier, constraint?: TypeNode, expression?: Expression, defaultType?: TypeNode): TypeParameterDeclaration
createSyntheticReferenceExpression(expression: Expression, thisArg: Expression): SyntheticReferenceExpression
createJSDocTypeLiteral(jsdocPropertyTags?: readonly JSDocTag[], isArrayType?: boolean): JSDocTypeLiteral
createForInStatement(awaitModifier: AwaitKeyword | undefined, initializer: ForInitializer, expression: Expression, statement: Statement): ForInStatement
createForOfStatement(awaitModifier: AwaitKeyword | undefined, initializer: ForInitializer, expression: Expression, statement: Statement): ForOfStatement
createObjectBindingPattern(elements: readonly BindingElement[]): ObjectBindingPattern
createArrayBindingPattern(elements: readonly BindingElement[]): ArrayBindingPattern
createJSDocParameterTag(tagName: Identifier, name: EntityName, isBracketed: boolean, typeExpression: TypeNode | undefined, isNameFirst: boolean, comment: readonly JSDocComment[] | undefined): JSDocParameterTag
createJSDocPropertyTag(tagName: Identifier, name: EntityName, isBracketed: boolean, typeExpression: TypeNode | undefined, isNameFirst: boolean, comment: readonly JSDocComment[] | undefined): JSDocPropertyTag
createSourceFile(statements: readonly Statement[], endOfFileToken: EndOfFile, text: string, fileName: RootedFilePath, path: PathKey): SourceFile
```

## update* names (171)

Each takes the existing node first, then the same parameters as its `create*` twin; it returns the same node when nothing changed.

updateQualifiedName, updateComputedPropertyName, updateDecorator, updateIfStatement, updateDoStatement, updateWhileStatement, updateForStatement, updateBreakStatement, updateContinueStatement, updateReturnStatement, updateWithStatement, updateSwitchStatement, updateCaseBlock, updateCaseClause, updateDefaultClause, updateThrowStatement, updateTryStatement, updateCatchClause, updateLabeledStatement, updateExpressionStatement, updateBlock, updateVariableStatement, updateVariableDeclaration, updateVariableDeclarationList, updateParameterDeclaration, updateBindingElement, updateMissingDeclaration, updateFunctionDeclaration, updateClassDeclaration, updateClassExpression, updateHeritageClause, updateInterfaceDeclaration, updateTypeAliasDeclaration, updateEnumMember, updateEnumDeclaration, updateModuleBlock, updateImportDeclaration, updateExternalModuleReference, updateNamespaceImport, updateNamedImports, updateExportAssignment, updateNamespaceExportDeclaration, updateNamespaceExport, updateNamedExports, updateExportSpecifier, updateCallSignatureDeclaration, updateConstructSignatureDeclaration, updateConstructorDeclaration, updateGetAccessorDeclaration, updateSetAccessorDeclaration, updateIndexSignatureDeclaration, updateMethodSignatureDeclaration, updateMethodDeclaration, updatePropertySignatureDeclaration, updatePropertyDeclaration, updateClassStaticBlockDeclaration, updateBinaryExpression, updatePrefixUnaryExpression, updatePostfixUnaryExpression, updateYieldExpression, updateArrowFunction, updateFunctionExpression, updateAsExpression, updateSatisfiesExpression, updateConditionalExpression, updatePropertyAccessExpression, updateElementAccessExpression, updateCallExpression, updateNewExpression, updateMetaProperty, updateNonNullExpression, updateSpreadElement, updateTemplateExpression, updateTemplateSpan, updateTaggedTemplateExpression, updateParenthesizedExpression, updateArrayLiteralExpression, updateObjectLiteralExpression, updateSpreadAssignment, updatePropertyAssignment, updateShorthandPropertyAssignment, updateDeleteExpression, updateTypeOfExpression, updateVoidExpression, updateAwaitExpression, updateTypeAssertion, updateUnionTypeNode, updateIntersectionTypeNode, updateConditionalTypeNode, updateTypeOperatorNode, updateInferTypeNode, updateArrayTypeNode, updateIndexedAccessTypeNode, updateTypeReferenceNode, updateExpressionWithTypeArguments, updateLiteralTypeNode, updateTypePredicateNode, updateImportAttribute, updateImportAttributes, updateTypeQueryNode, updateMappedTypeNode, updateTypeLiteralNode, updateTupleTypeNode, updateNamedTupleMember, updateOptionalTypeNode, updateRestTypeNode, updateParenthesizedTypeNode, updateFunctionTypeNode, updateConstructorTypeNode, updateTemplateLiteralTypeNode, updateTemplateLiteralTypeSpan, updateSyntheticExpression, updatePartiallyEmittedExpression, updateJsxElement, updateJsxAttributes, updateJsxNamespacedName, updateJsxOpeningElement, updateJsxSelfClosingElement, updateJsxFragment, updateJsxAttribute, updateJsxSpreadAttribute, updateJsxClosingElement, updateJsxExpression, updateSyntaxList, updateJSDoc, updateJSDocTypeExpression, updateJSDocNonNullableType, updateJSDocNullableType, updateJSDocVariadicType, updateJSDocOptionalType, updateJSDocTypeTag, updateJSDocUnknownTag, updateJSDocTemplateTag, updateJSDocReturnTag, updateJSDocPublicTag, updateJSDocPrivateTag, updateJSDocProtectedTag, updateJSDocReadonlyTag, updateJSDocOverrideTag, updateJSDocDeprecatedTag, updateJSDocSeeTag, updateJSDocImplementsTag, updateJSDocAugmentsTag, updateJSDocSatisfiesTag, updateJSDocThrowsTag, updateJSDocThisTag, updateJSDocImportTag, updateJSDocCallbackTag, updateJSDocOverloadTag, updateJSDocTypedefTag, updateJSDocSignature, updateJSDocNameReference, updateModuleDeclaration, updateImportEqualsDeclaration, updateExportDeclaration, updateImportTypeNode, updateImportClause, updateImportSpecifier, updateJSDocLink, updateJSDocLinkPlain, updateJSDocLinkCode, updateTypeParameterDeclaration, updateSyntheticReferenceExpression, updateJSDocTypeLiteral, updateForInStatement, updateForOfStatement, updateObjectBindingPattern, updateArrayBindingPattern, updateJSDocParameterTag, updateJSDocPropertyTag, updateSourceFile

## Generated guards (`typescript/ast` or `typescript/ast/is`) (328)

isToken, isIdentifier, isPrivateIdentifier, isQualifiedName, isComputedPropertyName, isDecorator, isEmptyStatement, isIfStatement, isDoStatement, isWhileStatement, isForStatement, isBreakStatement, isContinueStatement, isReturnStatement, isWithStatement, isSwitchStatement, isCaseBlock, isCaseClause, isDefaultClause, isThrowStatement, isTryStatement, isCatchClause, isDebuggerStatement, isLabeledStatement, isExpressionStatement, isBlock, isVariableStatement, isVariableDeclaration, isVariableDeclarationList, isParameterDeclaration, isBindingElement, isMissingDeclaration, isFunctionDeclaration, isClassDeclaration, isClassExpression, isHeritageClause, isInterfaceDeclaration, isTypeAliasDeclaration, isEnumMember, isEnumDeclaration, isModuleBlock, isNotEmittedStatement, isNotEmittedTypeElement, isImportDeclaration, isExternalModuleReference, isNamespaceImport, isNamedImports, isExportAssignment, isNamespaceExportDeclaration, isNamespaceExport, isNamedExports, isExportSpecifier, isCallSignatureDeclaration, isConstructSignatureDeclaration, isConstructorDeclaration, isGetAccessorDeclaration, isSetAccessorDeclaration, isIndexSignatureDeclaration, isMethodSignatureDeclaration, isMethodDeclaration, isPropertySignatureDeclaration, isPropertyDeclaration, isSemicolonClassElement, isClassStaticBlockDeclaration, isOmittedExpression, isKeywordExpression, isStringLiteral, isNumericLiteral, isBigIntLiteral, isRegularExpressionLiteral, isNoSubstitutionTemplateLiteral, isBinaryExpression, isPrefixUnaryExpression, isPostfixUnaryExpression, isYieldExpression, isArrowFunction, isFunctionExpression, isAsExpression, isSatisfiesExpression, isConditionalExpression, isPropertyAccessExpression, isElementAccessExpression, isCallExpression, isNewExpression, isMetaProperty, isNonNullExpression, isSpreadElement, isTemplateExpression, isTemplateSpan, isTaggedTemplateExpression, isParenthesizedExpression, isArrayLiteralExpression, isObjectLiteralExpression, isSpreadAssignment, isPropertyAssignment, isShorthandPropertyAssignment, isDeleteExpression, isTypeOfExpression, isVoidExpression, isAwaitExpression, isTypeAssertion, isKeywordTypeNode, isUnionTypeNode, isIntersectionTypeNode, isConditionalTypeNode, isTypeOperatorNode, isInferTypeNode, isArrayTypeNode, isIndexedAccessTypeNode, isTypeReferenceNode, isExpressionWithTypeArguments, isLiteralTypeNode, isThisTypeNode, isTypePredicateNode, isImportAttribute, isImportAttributes, isTypeQueryNode, isMappedTypeNode, isTypeLiteralNode, isTupleTypeNode, isNamedTupleMember, isOptionalTypeNode, isRestTypeNode, isParenthesizedTypeNode, isFunctionTypeNode, isConstructorTypeNode, isTemplateHead, isTemplateMiddle, isTemplateTail, isTemplateLiteralTypeNode, isTemplateLiteralTypeSpan, isSyntheticExpression, isPartiallyEmittedExpression, isJsxElement, isJsxAttributes, isJsxNamespacedName, isJsxOpeningElement, isJsxSelfClosingElement, isJsxFragment, isJsxOpeningFragment, isJsxClosingFragment, isJsxAttribute, isJsxSpreadAttribute, isJsxClosingElement, isJsxExpression, isJsxText, isSyntaxList, isJSDoc, isJSDocTypeExpression, isJSDocNonNullableType, isJSDocNullableType, isJSDocAllType, isJSDocVariadicType, isJSDocOptionalType, isJSDocTypeTag, isJSDocUnknownTag, isJSDocTemplateTag, isJSDocReturnTag, isJSDocPublicTag, isJSDocPrivateTag, isJSDocProtectedTag, isJSDocReadonlyTag, isJSDocOverrideTag, isJSDocDeprecatedTag, isJSDocSeeTag, isJSDocImplementsTag, isJSDocAugmentsTag, isJSDocSatisfiesTag, isJSDocThrowsTag, isJSDocThisTag, isJSDocImportTag, isJSDocCallbackTag, isJSDocOverloadTag, isJSDocTypedefTag, isJSDocSignature, isJSDocNameReference, isSourceFile, isModuleDeclaration, isImportEqualsDeclaration, isExportDeclaration, isImportTypeNode, isImportClause, isImportSpecifier, isJSDocText, isJSDocLink, isJSDocLinkPlain, isJSDocLinkCode, isTypeParameterDeclaration, isSyntheticReferenceExpression, isJSDocTypeLiteral, isForInStatement, isForOfStatement, isObjectBindingPattern, isArrayBindingPattern, isJSDocParameterTag, isJSDocPropertyTag, isHeritageClauseElement, isAccessExpression, isDeclarationName, isModuleName, isModuleExportName, isPropertyName, isModuleBody, isJSDocFullName, isModuleReference, isNamedImportBindings, isNamedExportBindings, isMemberName, isEntityName, isBindingName, isModifierLike, isJsxChild, isJsxAttributeLike, isJsxAttributeName, isJsxAttributeValue, isCaseOrDefaultClause, isClassLikeDeclaration, isAccessorDeclaration, isLiteralLikeNode, isLiteralExpression, isUnionOrIntersectionTypeNode, isTemplateLiteralLikeNode, isTemplateMiddleOrTail, isTemplateLiteral, isTypePredicateParameterName, isImportAttributeName, isJSDocComment, isSignatureDeclaration, isStringLiteralLikeNode, isNumericOrStringLikeLiteral, isObjectLiteralLikeNode, isObjectTypeDeclaration, isJsxOpeningLikeElement, isNamedImportsOrExports, isBreakOrContinueStatement, isCallLikeExpression, isFunctionLikeDeclaration, isVariableOrParameterDeclaration, isVariableOrPropertyDeclaration, isCallOrNewExpression, isImportClauseOrBindingPattern, isAnyImportSyntax, isArrayBindingElement, isAssertionExpression, isBooleanLiteral, isDestructuringAssignment, isLiteralToken, isModifier, isObjectLiteralElementLike, isPropertyNameLiteral, isPseudoLiteralToken, isTemplateLiteralToken, isArrayDestructuringAssignment, isObjectDestructuringAssignment, isFunctionBody, isTriviaKind, isPseudoLiteralKind, isModifierKind, isKeywordTypeKind, isKeywordExpressionKind, isJsxTokenKind, isImportPhaseModifierKind, isPostfixUnaryOperator, isPrefixUnaryOperator, isAssignmentOperator, isBinaryOperator, isExponentiationOperator, isMultiplicativeOperator, isMultiplicativeOperatorOrHigher, isAdditiveOperator, isAdditiveOperatorOrHigher, isShiftOperator, isShiftOperatorOrHigher, isRelationalOperator, isRelationalOperatorOrHigher, isEqualityOperator, isEqualityOperatorOrHigher, isBitwiseOperator, isBitwiseOperatorOrHigher, isLogicalOperator, isLogicalOperatorOrHigher, isCompoundAssignmentOperator, isAssignmentOperatorOrHigher, isLogicalOrCoalescingAssignmentOperator, isLiteralKind, isPunctuationKind, isKeywordKind, isTokenKind, isJSDocNodeKind, isEndOfFile, isDotToken, isDotDotDotToken, isQuestionToken, isExclamationToken, isColonToken, isEqualsToken, isAsteriskToken, isEqualsGreaterThanToken, isPlusToken, isMinusToken, isQuestionDotToken, isAssertsKeyword, isAssertKeyword, isAwaitKeyword, isCaseKeyword, isAbstractKeyword, isAccessorKeyword, isAsyncKeyword, isConstKeyword, isDeclareKeyword, isDefaultKeyword, isExportKeyword, isInKeyword, isPrivateKeyword, isProtectedKeyword, isPublicKeyword, isReadonlyKeyword, isOutKeyword, isOverrideKeyword, isStaticKeyword, isBinaryOperatorToken, isAssignmentOperatorToken, isNullLiteral, isTrueLiteral, isFalseLiteral, isThisExpression, isSuperExpression, isImportExpression

## Hand-written guards and helpers in `is.d.ts` (54)

canHaveDecorators, canHaveModifiers, isAutoAccessorPropertyDeclaration, isTypeNode, isStatement, isExpression, isValidTypeOnlyAliasUseSite, findAncestor, isJSDocLinkLike, isBlockOrExpression, isLeftHandSideExpression, skipPartiallyEmittedExpressions, isUnaryExpression, isBindingPattern, isConciseBody, isForInitializer, isQuestionOrExclamationToken, isIdentifierOrThisTypeNode, isReadonlyKeywordOrPlusOrMinusToken, isQuestionOrPlusOrMinusToken, isTemplateMiddleOrTemplateTail, isLiteralTypeLiteral, isIdentifierOrJSDocNamespaceDeclaration, isJSDocTypeExpressionOrJSDocTypeLiteral, isJsxTagNameExpression, isCallChain, isClassElement, isConstTypeReference, isDeclarationStatement, isElementAccessChain, isEmptyBindingElement, isEmptyBindingPattern, isFunctionLike, isFunctionOrConstructorTypeNode, isImportOrExportSpecifier, isIterationStatement, isJsxCallLike, isNonNullChain, isNullishCoalesce, isObjectLiteralElement, isOptionalChain, isParameterPropertyDeclaration, isPropertyAccessChain, isPropertyAccessOrQualifiedName, isRestParameter, isStringLiteralOrJsxExpression, isStringTextContainingNode, isTypeElement, isClassOrTypeElement, isTypeOnlyImportDeclaration, isTypeOnlyExportDeclaration, isTypeOnlyImportOrExportDeclaration, isPartOfTypeOnlyImportOrExportDeclaration, isPartOfTypeNode
