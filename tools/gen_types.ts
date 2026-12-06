#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable no-console -- CLI script: stdout/stderr are its interface */

// Generates `cli/dts/lib.de-runtime.d.ts`, the type definitions `de-runtime types` prints (as `deno types` does for
// `lib.deno.d.ts`), from the runtime's own TypeScript with the TypeScript 7 API.
//
// The runtime does not declare `Deno` or the web globals anywhere: they are built from descriptor objects at
// bootstrap (`denoNs`, `windowOrWorkerGlobalScope`, `core.defineGlobalProperties(...)`, ...). So the generator
// reads those object literals from the AST (`ROOTS` below), asks the checker for the type of each value, and
// prints the declarations itself: `declare class` / `function` / `var` per global, a `declare namespace Deno`,
// and the named types they refer to (declared in `ext/` and `runtime/js/`). What is left out:
//   - members keyed by a symbol, `#private`, `private` and `protected` members (the runtime's internals);
//   - everything that is not reachable from a root.
// A type is only as good as the source's annotations: a parameter the WebIDL converters validate at runtime is
// `unknown`, an op that returns a serde value is `any`. The summary on stderr lists where they are.
//
//   tools/gen_types.ts [--check]     write the file (--check: fail when the committed one is out of date)
//   tools/gen_types.ts --selftest [--update]   check the generator on tools/gen_types_fixtures (--update: rewrite expected.d.ts)
import { readdir, readFile, writeFile } from "node:fs/promises";
import {
  API,
  NodeBuilderFlags,
  ObjectFlags,
  SignatureKind,
  SymbolFlags,
} from "typescript@7.1.1-rc/async";
import type {
  Printer,
  Project,
  Signature,
  Symbol as TsSymbol,
  Type,
} from "typescript@7.1.1-rc/async";
import * as ast from "typescript@7.1.1-rc/ast";
import { join, ROOT_PATH } from "./util.ts";

const { SyntaxKind } = ast;

// The two scopes the public surface is assembled in (a nested scope is a string like `deno.test`).
type Scope = "global" | "deno";
const SCOPES: Scope[] = ["global", "deno"];

/** One description of where a scope's members are assembled (see ROOTS). */
interface Root {
  file: string;
  variable?: string;
  define?: string;
  contains?: string;
  assigned?: string;
  initializerArgument?: number;
  unstable?: string;
}

/** What the generator reads: the production tree or the fixture tree. */
interface Config {
  root: string;
  output: string;
  tsconfig: string;
  roots: Record<Scope, Root[]>;
  skip: Record<Scope, Set<string>>;
  pick: Record<string, string>;
  internal: Record<string, string[]>;
  supplement: string;
  quiet: boolean;
}

const OUTPUT = join(ROOT_PATH, "cli/dts/lib.de-runtime.d.ts");
const TSCONFIG = join(ROOT_PATH, "tsconfig.json");

// Where the public surface is assembled. `define` is a call `core.defineGlobalProperties(<target>, {...})` or
// `ObjectDefineProperties(<target>, {...})`; `contains` picks the call whose literal has that key.
// `unstable` marks the members of a feature that needs a flag.
const ROOTS: Record<Scope, Root[]> = {
  deno: [
    { file: "runtime/js/90_deno_ns.ts", variable: "denoNs" },
    { file: "runtime/js/90_deno_ns.ts", define: "denoNs" },
    // `finalDenoNs` is built by `ObjectDefineProperties({ internal, test, bench }, ...)` in the bootstrap.
    {
      file: "runtime/js/99_main.ts",
      variable: "finalDenoNs",
      initializerArgument: 0,
    },
    { file: "runtime/js/99_main.ts", define: "finalDenoNs" },
    {
      file: "runtime/js/90_deno_ns.ts",
      variable: "netUnstable",
      unstable: "net",
    },
    {
      file: "runtime/js/90_deno_ns.ts",
      define: "netUnstable",
      unstable: "net",
    },
  ],
  global: [
    {
      file: "runtime/js/98_global_scope_shared.ts",
      variable: "windowOrWorkerGlobalScope",
    },
    {
      file: "runtime/js/98_global_scope_shared.ts",
      assigned: "unstableForWindowOrWorkerGlobalScope",
    },
    {
      file: "runtime/js/98_global_scope_window.ts",
      variable: "mainRuntimeGlobalProperties",
    },
    {
      file: "runtime/js/99_main.ts",
      define: "globalThis",
      contains: "closed",
    },
  ],
};

// Not part of the public surface, although the object literals above have them.
const SKIP: Record<Scope, Set<string>> = {
  deno: new Set(["internal"]),
  global: new Set(),
};

// A name declared more than once in the sources: the file of the declaration the public types mean.
const PICK: Record<string, string> = {
  Listener: "ext/net/01_net.ts",
};

// Members that are the runtime's own plumbing, not API: the statics and constructor of classes whose Rust side
// (`#[op2]` `objects = [...]`) has to expose them to the JS that mints the instances. The key is the member as
// printed (`static create`); `constructor` makes the constructor `protected`. An entry that matches nothing is an error.
const INTERNAL: Record<string, string[]> = {
  ReadableStreamBYOBRequest: ["constructor"],
  ReadableByteStreamController: ["constructor"],
  ReadableStreamDefaultController: ["constructor"],
  TransformStreamDefaultController: ["constructor"],
  WritableStreamDefaultController: ["constructor"],
  FsFile: ["constructor"],
};

const SUPPLEMENT = `
declare function queueMicrotask(callback: () => void): void;
declare var addEventListener: EventTarget["addEventListener"];
declare var removeEventListener: EventTarget["removeEventListener"];
declare var dispatchEvent: EventTarget["dispatchEvent"];
declare var onbeforeunload: ((this: typeof globalThis, ev: Event) => any) | null;
declare var onerror: ((this: typeof globalThis, ev: ErrorEvent) => any) | null;
declare var onload: ((this: typeof globalThis, ev: Event) => any) | null;
declare var onunload: ((this: typeof globalThis, ev: Event) => any) | null;
`;

// The event type of the `on<name>` handlers that defineEventHandler installs (default: Event), by "Class.name" or name.
const EVENT_TYPES: Record<string, string> = {
  message: "MessageEvent",
  messageerror: "MessageEvent",
  close: "CloseEvent",
  "Worker.error": "ErrorEvent",
};

const FLAGS =
  NodeBuilderFlags.NoTruncation |
  NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope |
  NodeBuilderFlags.WriteTypeArgumentsOfSignature;

// What the generator reads: the production tree, or the tree of tools/gen_types_fixtures (--selftest).
const PRODUCTION: Config = {
  root: ROOT_PATH,
  output: OUTPUT,
  tsconfig: TSCONFIG,
  roots: ROOTS,
  skip: SKIP,
  pick: PICK,
  internal: INTERNAL,
  supplement: SUPPLEMENT,
  quiet: false,
};
let cfg: Config = PRODUCTION;
const warnings: string[] = [];
const warn = (message: string) => warnings.push(message);

/** Generates the declarations of the tree `config` describes. */
async function run(config: Config): Promise<string> {
  cfg = config;
  warnings.length = 0;
  const api = new API({ cwd: cfg.root });
  try {
    const snapshot = await api.createSnapshot({ openProjects: [cfg.tsconfig] });
    const project = snapshot.getConfiguredProject(cfg.tsconfig);
    if (!project) throw new Error(`no project opened for ${cfg.tsconfig}`);
    return await generate(project, api.printer);
  } finally {
    await api.close();
  }
}

async function main(check: boolean) {
  const text = await run(PRODUCTION);
  for (const w of warnings) console.error(`warning: ${w}`);
  if (check) {
    const current = await readFile(OUTPUT, "utf8").catch(() => "");
    if (current !== text) {
      console.error(
        `${OUTPUT} is out of date; regenerate it with tools/gen_types.ts`,
      );
      process.exit(1);
    }
    console.log("gen_types: up to date");
  } else {
    await writeFile(OUTPUT, text);
    console.log(`wrote ${OUTPUT}`);
  }
}

// The generator on a small tree (tools/gen_types_fixtures: a Deno root, a global root, internal members, handle
// constructors, hidden overload implementations, PICK, private members, unreachable classes), against its
// expected.d.ts, and the errors it has to raise.
async function selftest(update: boolean) {
  const root = join(ROOT_PATH, "tools/gen_types_fixtures");
  const expectedPath = join(root, "expected.d.ts");
  const fixture: Config = {
    root,
    output: expectedPath,
    tsconfig: join(root, "tsconfig.json"),
    roots: {
      deno: [{ file: "runtime/js/90_deno_ns.ts", variable: "denoNs" }],
      global: [
        {
          file: "runtime/js/98_global_scope.ts",
          variable: "windowOrWorkerGlobalScope",
        },
      ],
    },
    skip: { deno: new Set(["internal"]), global: new Set() },
    pick: {},
    internal: { Widget: ["constructor", "static create"] },
    supplement: "declare var fixtureSupplement: number;",
    quiet: true,
  };
  const failures: string[] = [];
  const text = await run(fixture);
  if (warnings.length) failures.push(`warnings: ${warnings.join("; ")}`);
  if (update) {
    await writeFile(expectedPath, text);
    console.log(`wrote ${expectedPath}`);
  } else {
    const expected = await readFile(expectedPath, "utf8").catch(() => "");
    if (text !== expected) {
      const a = text.split("\n");
      const b = expected.split("\n");
      const i = a.findIndex((line, n) => line !== b[n]);
      failures.push(
        `expected.d.ts line ${i + 1}\n    generated: ${a[i]}\n    expected:  ${b[i]}`,
      );
    }
  }
  const REJECTED: [string, Config, RegExp][] = [
    [
      "an INTERNAL member that does not exist",
      { ...fixture, internal: { Widget: ["static missing"] } },
      /INTERNAL: Widget has no member "static missing"/,
    ],
  ];
  for (const [what, config, pattern] of REJECTED) {
    try {
      await run(config);
      failures.push(`accepted ${what}`);
    } catch (e) {
      if (!pattern.test(String((e as Error | undefined)?.message))) {
        failures.push(
          `wrong error for ${what}: ${(e as Error | undefined)?.message}`,
        );
      }
    }
  }
  if (failures.length) {
    console.error(`gen_types selftest failed:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  console.log("gen_types selftest ok");
}

const args = Bun.argv.slice(2);
if (args.includes("--selftest")) await selftest(args.includes("--update"));
else await main(args.includes("--check"));

/** A named type waiting to be declared. */
interface Pending {
  symbol: TsSymbol;
  scope: string;
}

/** A declaration printed for a scope: `named` marks the types reached by reference. */
interface PrintedItem {
  name: string;
  text: string;
  named?: true;
}

/** A member of a class or interface as printed: `key` is the member as written (`static create`). */
interface MemberEntry {
  key: string;
  lines: string[];
}

/** The classes, interfaces, aliases and enums the runtime's sources declare. */
type NamedDeclaration =
  | ast.ClassDeclaration
  | ast.InterfaceDeclaration
  | ast.TypeAliasDeclaration
  | ast.EnumDeclaration;

/**
 * A declaration of a class, interface, alias or enum: the members of those that the generator reads. (The API
 * types a declaration as the bare `DeclarationBase`.)
 */
type DeclNode = ast.Declaration & {
  readonly modifiers?: readonly ast.ModifierLike[] | undefined;
  readonly typeParameters?: readonly ast.TypeParameterDeclaration[] | undefined;
  readonly heritageClauses?: readonly ast.HeritageClause[] | undefined;
  readonly members?: readonly ast.Node[] | undefined;
  readonly name?: ast.Node | undefined;
};

/** What `unwrapDescriptor` found in the expression of a descriptor. */
interface Descriptor {
  value?: ast.Node | undefined;
  getter?: ast.Node | undefined;
  readonly?: boolean;
  writable?: boolean;
}

/** A property of an object literal: its name and the node that gives its value. */
interface LiteralProperty {
  name: string;
  expr: ast.Node;
}

/** A property of a root literal, with the feature flag it needs. */
interface RootProperty extends LiteralProperty {
  unstable: string | undefined;
}

/** A member of a scope: what is known before and after `classify`. */
interface Member {
  scope: string;
  name: string;
  type: Type;
  docSymbols?: (TsSymbol | undefined)[];
  expr?: ast.Node;
  unstable?: string | undefined;
  value?: ast.Node | undefined;
  getter?: ast.Node | undefined;
  readonly?: boolean | undefined;
  writable?: boolean | undefined;
  depthName?: string | undefined;
  kind?: "class" | "function" | "namespace" | "value";
  symbol?: TsSymbol;
  signatures?: readonly Signature[];
  children?: Member[];
}

async function generate(project: Project, printer: Printer): Promise<string> {
  const { checker, program } = project;
  // the handles of the Rust side: `export interface XResource { readonly [cppgcBrand]: "XResource" }`
  const resourceBrands = new RegExp(
    `\\b(${[
      ...(
        await readFile(join(cfg.root, "libs/core/ops.d.ts"), "utf8")
      ).matchAll(/^export interface (\w+) \{ readonly \[cppgcBrand\]/gm),
    ]
      .map((m) => m[1])
      .join("|")})\\b`,
  );
  // `defineEventHandler(X.prototype, "open")` installs an `onopen` accessor at run time: class -> event names
  const eventHandlers = new Map<string, string[]>();
  for (const dir of ["ext", "runtime/js"]) {
    const base = join(cfg.root, dir);
    for (const rel of await readdir(base, { recursive: true })) {
      if (!rel.endsWith(".ts") || rel.endsWith(".d.ts")) continue;
      const text = await readFile(join(base, rel), "utf8");
      for (const m of text.matchAll(
        /\bdefineEventHandler\(\s*(\w+)\.prototype,\s*"(\w+)"/g,
      )) {
        const names = eventHandlers.get(m[1]!) ?? [];
        names.push(m[2]!);
        eventHandlers.set(m[1]!, names);
      }
    }
  }
  const usedInternal = new Set<string>();
  const isSource = (name: string) =>
    (name.startsWith(join(cfg.root, "ext") + "/") ||
      name.startsWith(join(cfg.root, "runtime/js") + "/")) &&
    name.endsWith(".ts") &&
    !name.endsWith(".d.ts");

  // ---- the index of named types declared by the runtime's sources ------------------------------------------

  /** name -> symbols of the class/interface/alias/enum declarations with that name */
  const index = new Map<string, TsSymbol[]>();
  const NAMED = new Set<ast.SyntaxKind>([
    SyntaxKind.ClassDeclaration,
    SyntaxKind.InterfaceDeclaration,
    SyntaxKind.TypeAliasDeclaration,
    SyntaxKind.EnumDeclaration,
  ]);
  const isNamed = (n: ast.Node): n is NamedDeclaration => NAMED.has(n.kind);
  const opsDts = join(cfg.root, "libs/core/ops.d.ts");
  for (const name of await program.getSourceFileNames()) {
    // the dictionaries of ops.d.ts (WebIDL options bags) are public types; its handles and classes are not
    const isOps = name === opsDts;
    if (!isSource(name) && !isOps) continue;
    const sf = await program.getSourceFile(name);
    if (!sf) continue;
    for (const statement of sf.statements) {
      if (!isNamed(statement) || !statement.name) continue;
      if (
        isOps &&
        (!ast.isInterfaceDeclaration(statement) ||
          /Brand\b/.test(statement.getText()))
      )
        continue;
      const symbol = await checker.getSymbolAtLocation(statement.name);
      if (!symbol) continue;
      const list = index.get(statement.name.text) ?? [];
      if (!list.some((s) => s.id === symbol.id)) list.push(symbol);
      index.set(statement.name.text, list);
    }
  }

  // ---- printing ----------------------------------------------------------------------------------------------

  // `const brand: unique symbol` and the like are the runtime's keys: not part of a public type.
  const uniqueSymbols = new Set<string>();
  for (const name of await program.getSourceFileNames()) {
    if (!isSource(name)) continue;
    const sf = await program.getSourceFile(name);
    for (const statement of sf?.statements ?? []) {
      if (!ast.isVariableStatement(statement)) continue;
      for (const d of statement.declarationList.declarations) {
        if (d.type?.getText() === "unique symbol" && ast.isIdentifier(d.name))
          uniqueSymbols.add(d.name.text);
      }
    }
  }
  const uniqueAlt = [...uniqueSymbols].join("|");
  const clean = (text: string) => {
    let result = text
      .replace(/import\("[^"]*"\)\./g, "")
      .replace(/^\s*__proto__: null;?\n/gm, "")
      .replace(/\b__proto__: null;\s*/g, "")
      // the printer indents by four
      .replace(/^( +)/gm, (spaces: string) => " ".repeat(spaces.length >> 1));
    if (uniqueAlt) {
      result = result
        .replace(
          new RegExp(`^\\s*\\[(${uniqueAlt})\\]\\??: [^;]+;\\n`, "gm"),
          "",
        )
        .replace(new RegExp(`\\s*\\| typeof (${uniqueAlt})\\b`, "g"), "")
        .replace(new RegExp(`\\btypeof (${uniqueAlt})\\s*\\|\\s*`, "g"), "");
    }
    return result;
  };

  async function printType(type: Type, extraFlags = 0): Promise<string> {
    const node = await checker.typeToTypeNode(
      type,
      undefined,
      FLAGS | extraFlags,
    );
    if (!node) return "unknown";
    return clean(await printer.printNode(node));
  }

  async function printSignature(
    signature: Signature,
    kind: ast.SyntaxKind,
    extraFlags = 0,
  ): Promise<string> {
    const node = await checker.signatureToSignatureDeclaration(
      signature,
      kind,
      undefined,
      FLAGS | extraFlags,
    );
    if (!node) throw new Error("cannot print a signature");
    // `({ port, hostname }: Options)` -> `(options: Options)`: the names of a destructuring are not the API
    return clean(await printer.printNode(node))
      .replace(/;\s*$/, "")
      .replace(/(?<=\(|, )\{ [\w$, ]*\}(?=\??: )/g, "options");
  }

  const IDENT = /^[A-Za-z_$][\w$]*$/;
  const propName = (name: string) =>
    IDENT.test(name) ? name : JSON.stringify(name);

  const indent = (text: string, depth: number) =>
    depth === 0
      ? text
      : text
          .split("\n")
          .map((line) => (line ? "  ".repeat(depth) + line : line))
          .join("\n");

  async function docBlock(
    symbols: (TsSymbol | undefined)[],
    tags: string[] = [],
  ): Promise<string> {
    for (let symbol of symbols) {
      if (!symbol) continue;
      if (symbol.flags & SymbolFlags.Alias) {
        const alias = symbol;
        symbol = await checker.getAliasedSymbol(alias).catch(() => alias);
      }
      const doc = (await symbol.getDocumentationComment(checker)).trim();
      const jsTags = await symbol.getJsDocTags(checker);
      if (!doc && jsTags.length === 0 && tags.length === 0) continue;
      const lines = doc ? doc.split("\n") : [];
      const tagLines = [
        ...jsTags.map((t) => `@${t.name}${t.text ? " " + t.text : ""}`),
        ...tags,
      ];
      if (lines.length && tagLines.length) lines.push("");
      lines.push(...tagLines);
      return ["/**", ...lines.map((l) => (" * " + l).trimEnd()), " */"].join(
        "\n",
      );
    }
    return "";
  }

  // ---- named types -------------------------------------------------------------------------------------------

  /** symbol id -> scope ("global" | "deno") it is declared in */
  const declared = new Map<number, string>();
  /** the symbols of the classes that are values of the global scope or of Deno */
  const rootClasses = new Set<number>();
  const pending: Pending[] = [];
  const ambiguous = new Map<
    string,
    { candidates: TsSymbol[]; owners: Set<string> }
  >();

  function enqueue(symbol: TsSymbol, scope: string) {
    if (declared.has(symbol.id)) return;
    // a nested scope (`deno.test`) has no list of its own: the type goes to its root scope
    const root = scope.split(".")[0] as string;
    declared.set(symbol.id, root);
    pending.push({ symbol, scope: root });
  }

  /** Queues the named types a printed declaration refers to. */
  // Returns the text with the references to types of another scope qualified (`QuicConn` -> `Deno.QuicConn`).
  async function scan(
    text: string,
    scope: string,
    owner: string,
  ): Promise<string> {
    const qualified: { at: number; length: number; name: string }[] = [];
    for (const m of text.matchAll(
      /(?<![.\w$])[A-Za-z_$][\w$]*(?![\w$])(?!\s*\??:)/g,
    )) {
      const candidates = index.get(m[0]);
      if (!candidates) continue;
      let chosen: TsSymbol | undefined =
        candidates.length === 1 ? candidates[0] : undefined;
      if (!chosen) {
        // a class that is a root (`Request`, `Response`) is the public one
        const roots = candidates.filter((s) => declared.has(s.id));
        if (roots.length === 1) chosen = roots[0];
      }
      const picked = cfg.pick[m[0]];
      if (!chosen && picked) {
        for (const s of candidates) {
          const files = await Promise.all(s.declarations.map((h) => h.path));
          if (files.some((f) => f.endsWith(picked))) chosen = s;
        }
      }
      if (!chosen) {
        const entry = ambiguous.get(m[0]) ?? { candidates, owners: new Set() };
        entry.owners.add(owner);
        ambiguous.set(m[0], entry);
        continue;
      }
      enqueue(chosen, scope);
      const home = declared.get(chosen.id);
      if (
        home !== undefined &&
        home !== "global" &&
        home !== scope &&
        !scope.startsWith(home + ".")
      ) {
        qualified.push({
          at: m.index,
          length: m[0].length,
          name: home.replace(/^deno/, "Deno"),
        });
      }
    }
    let result = text;
    for (const q of qualified.reverse()) {
      result = result.slice(0, q.at) + q.name + "." + result.slice(q.at);
    }
    return result;
  }

  const isPrivateMember = (symbol: TsSymbol, declarations: DeclNode[]) =>
    symbol.escapedName.startsWith("__@") ||
    symbol.escapedName.startsWith("__#") ||
    declarations.some((d) =>
      d.modifiers?.some(
        (m) =>
          m.kind === SyntaxKind.PrivateKeyword ||
          m.kind === SyntaxKind.ProtectedKeyword,
      ),
    );
  const SYNTHETIC = new Set([
    "__constructor",
    "__call",
    "__new",
    "__index",
    "prototype",
  ]);

  async function declarationsOf(symbol: TsSymbol): Promise<DeclNode[]> {
    const nodes: DeclNode[] = [];
    for (const handle of symbol.declarations) {
      const node = await handle.resolve(project);
      // the declarations of a class, interface or alias have these members
      if (node) nodes.push(node as DeclNode);
    }
    return nodes;
  }

  const hasModifier = (nodes: DeclNode[], kind: ast.SyntaxKind) =>
    nodes.some((d) => d.modifiers?.some((m) => m.kind === kind));
  const sliceText = (node: ast.Node) => node.getText().replace(/\s+/g, " ");
  // `streams.ReadableStream` in the source is `ReadableStream` in the declarations.
  const unqualify = (text: string) =>
    text.replace(/(?<![.\w$])[a-z][\w$]*\.(?=[A-Z])/g, "");

  function typeParameters(nodes: DeclNode[]): string {
    const node = nodes.find((n) => n.typeParameters?.length);
    if (!node?.typeParameters) return "";
    return `<${unqualify(node.typeParameters.map(sliceText).join(", "))}>`;
  }

  const isSourceClass = (s: TsSymbol) =>
    !!(s.flags & SymbolFlags.Class) &&
    !!index.get(s.name)?.some((x) => x.id === s.id);

  // A class `extends` entry is an `ExpressionWithTypeArguments`, an interface `extends` entry a `TypeReference`.
  async function baseSymbol(
    typeNode: ast.ExpressionWithTypeArguments | ast.TypeReferenceNode,
  ): Promise<TsSymbol | undefined> {
    let s = await checker.getSymbolAtLocation(
      ast.isExpressionWithTypeArguments(typeNode)
        ? typeNode.expression
        : typeNode.typeName,
    );
    if (s && s.flags & SymbolFlags.Alias) s = await checker.getAliasedSymbol(s);
    return s;
  }

  /**
   * The `extends` types that stay in a declaration, and the classes that are flattened into it: a class of the
   * sources that is not a value of the global scope or of `Deno` (`Deno.Conn`) does not exist at run time, so
   * it cannot be extended; its members are copied into the subclass.
   */
  async function bases(nodes: DeclNode[]) {
    const kept: string[] = [];
    const flattened: TsSymbol[] = [];
    for (const node of nodes) {
      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== SyntaxKind.ExtendsKeyword) continue;
        for (const t of clause.types) {
          const s = await baseSymbol(t);
          if (s && isSourceClass(s) && !rootClasses.has(s.id))
            flattened.push(s);
          else kept.push(unqualify(sliceText(t)));
        }
      }
    }
    return { kept, flattened };
  }

  /** The members of `table` (a symbol table of a class or interface): { key, lines }. */
  async function memberEntries(
    table: ReadonlyMap<ast.__String, TsSymbol>,
    isStatic: boolean,
  ): Promise<MemberEntry[]> {
    const entries: MemberEntry[] = [];
    for (const [, member] of table) {
      if (SYNTHETIC.has(member.escapedName)) continue;
      // A class symbol's members include its type parameters (`R` of `ReadableStream<R>`).
      if (member.flags & SymbolFlags.TypeParameter) continue;
      const nodes = await declarationsOf(member);
      let name: string;
      if (member.escapedName.startsWith("__@")) {
        // `[Symbol.asyncIterator]` is API; the runtime's own symbols are not
        const key = nodes[0]?.name;
        if (
          key &&
          ast.isComputedPropertyName(key) &&
          /^Symbol\.\w+$/.test(key.expression.getText())
        ) {
          name = `[${key.expression.getText()}]`;
        } else continue;
      } else if (member.escapedName.startsWith("__#")) {
        continue;
      } else {
        name = propName(member.name);
      }
      if (isPrivateMember(member, nodes)) continue;
      const type = await checker.getTypeOfSymbol(member);
      const doc = await docBlock([member]);
      const prefix = isStatic ? "static " : "";
      const optional = member.flags & SymbolFlags.Optional ? "?" : "";
      let body: string[];
      if (member.flags & SymbolFlags.Method) {
        const signatures = await checker.getSignaturesOfType(
          type,
          SignatureKind.Call,
        );
        body = [];
        for (const s of signatures) {
          const printed = await printSignature(s, SyntaxKind.MethodSignature);
          body.push(`${prefix}${name}${optional}${printed};`);
        }
        if (!body.length)
          body.push(`${prefix}${name}${optional}: ${await printType(type)};`);
      } else {
        const accessor = member.flags & SymbolFlags.Accessor;
        const readonly =
          hasModifier(nodes, SyntaxKind.ReadonlyKeyword) ||
          (accessor && !(member.flags & SymbolFlags.SetAccessor));
        body = [
          `${prefix}${readonly ? "readonly " : ""}${name}${optional}: ${await printType(type)};`,
        ];
      }
      entries.push({
        key: prefix + name,
        lines: [...(doc ? [doc] : []), ...body],
      });
    }
    return entries;
  }

  /** The members of a class by key, those of the classes flattened into it first (an override replaces them). */
  async function chainMap(
    symbol: TsSymbol,
    isStatic: boolean,
  ): Promise<Map<string, MemberEntry>> {
    const { flattened } = await bases(await declarationsOf(symbol));
    const entries = new Map<string, MemberEntry>();
    for (const base of flattened) {
      for (const [key, e] of await chainMap(base, isStatic))
        entries.set(key, e);
    }
    const table = isStatic
      ? await symbol.getExports()
      : await symbol.getMembers();
    for (const e of await memberEntries(table, isStatic)) entries.set(e.key, e);
    return entries;
  }
  async function chainLines(
    symbol: TsSymbol,
    isStatic: boolean,
    name?: string,
  ): Promise<string[]> {
    const hidden = new Set(cfg.internal[name ?? ""]);
    return [...(await chainMap(symbol, isStatic)).entries()].flatMap(
      ([key, e]) =>
        hidden.has(key) ? (usedInternal.add(`${name} ${key}`), []) : e.lines,
    );
  }

  // A root class (a value of the global scope or of `Deno`) is declared as a class. A class that is only reached by
  // reference (`Console`, `ServeHandlerInfo`) is made by the runtime: an interface, so it is not taken for a value.
  async function classDeclaration(
    symbol: TsSymbol,
    name: string,
    nodes: DeclNode[],
    scope: string,
  ): Promise<string> {
    const statics = await checker.getTypeOfSymbol(symbol);
    const body: string[] = [];
    const hidden = new Set(cfg.internal[name]);
    // a constructor that takes a resource of the Rust side (`libs/core/ops.d.ts`) can only be called by the runtime
    const takesResource = async () => {
      for (const s of await checker.getSignaturesOfType(
        statics,
        SignatureKind.Construct,
      )) {
        if (
          resourceBrands.test(await printSignature(s, SyntaxKind.Constructor))
        )
          return true;
      }
      return false;
    };
    // a constructor that throws "Illegal constructor" unless it is given the runtime's key
    const illegal = nodes.some((n) =>
      n.members?.some(
        (m) =>
          ast.isConstructorDeclaration(m) &&
          /["'`]illegal\s*constructor["'`]/i.test(m.getText()) &&
          (m.parameters.length === 0 ||
            /illegalConstructorKey|\bkey\b/.test(m.getText())),
      ),
    );
    if (illegal || hidden.has("constructor") || (await takesResource())) {
      if (hidden.has("constructor")) usedInternal.add(`${name} constructor`);
      body.push("protected constructor();");
    } else {
      for (const s of await checker.getSignaturesOfType(
        statics,
        SignatureKind.Construct,
      )) {
        const printed = await printSignature(s, SyntaxKind.Constructor);
        body.push(printed.replace(/^constructor\s*/, "constructor") + ";");
      }
    }
    body.push(...(await chainLines(symbol, true, name)));
    body.push(...(await chainLines(symbol, false, name)));
    for (const event of eventHandlers.get(name) ?? []) {
      const type =
        EVENT_TYPES[`${name}.${event}`] ?? EVENT_TYPES[event] ?? "Event";
      body.push(`on${event}: ((this: ${name}, ev: ${type}) => any) | null;`);
    }
    const abstract = hasModifier(nodes, SyntaxKind.AbstractKeyword)
      ? "abstract "
      : "";
    const { kept } = await bases(nodes);
    const extendsClause = kept.length ? ` extends ${kept.join(", ")}` : "";
    const head = `${scope === "global" ? "declare " : ""}${abstract}class ${name}${typeParameters(nodes)}${extendsClause}`;
    return `${head} {\n${indent(body.join("\n"), 1)}\n}`;
  }

  async function interfaceDeclaration(
    symbol: TsSymbol,
    name: string,
    nodes: DeclNode[],
    scope: string,
  ): Promise<string> {
    const type = await checker.getDeclaredTypeOfSymbol(symbol);
    const isClass = !!(symbol.flags & SymbolFlags.Class);
    const body: string[] = [];
    const declaredHere = async (signature: Signature) => {
      if (!signature.declaration) return true;
      const node = await signature.declaration.resolve(project);
      return !!node && nodes.some((n) => n === node.parent);
    };
    if (!isClass) {
      for (const kind of [SignatureKind.Call, SignatureKind.Construct]) {
        for (const s of await checker.getSignaturesOfType(type, kind)) {
          if (!(await declaredHere(s))) continue;
          const printed = await printSignature(
            s,
            kind === SignatureKind.Call
              ? SyntaxKind.CallSignature
              : SyntaxKind.ConstructSignature,
          );
          body.push(printed + ";");
        }
      }
      for (const info of await checker.getIndexInfosOfType(type)) {
        if (info.declaration) {
          const node = await info.declaration.resolve(project);
          if (!node || !nodes.some((n) => n === node.parent)) continue;
        }
        body.push(
          `${info.isReadonly ? "readonly " : ""}[key: ${await printType(info.keyType)}]: ${await printType(info.valueType)};`,
        );
      }
    }
    body.push(...(await chainLines(symbol, false)));
    const { kept } = await bases(nodes);
    const extendsClause = kept.length ? ` extends ${kept.join(", ")}` : "";
    const head = `${scope === "global" ? "declare " : ""}interface ${name}${typeParameters(nodes)}${extendsClause}`;
    return `${head} {\n${indent(body.join("\n"), 1)}\n}`;
  }

  async function declareNamed({ symbol, scope }: Pending) {
    const nodes = await declarationsOf(symbol);
    const doc = await docBlock([symbol]);
    let text: string;
    const prefix = scope === "global" ? "declare " : "";
    if (symbol.flags & (SymbolFlags.Class | SymbolFlags.Interface)) {
      text = await interfaceDeclaration(symbol, symbol.name, nodes, scope);
    } else if (symbol.flags & SymbolFlags.TypeAlias) {
      const type = await checker.getDeclaredTypeOfSymbol(symbol);
      text = `${prefix}type ${symbol.name}${typeParameters(nodes)} = ${await printType(type, NodeBuilderFlags.InTypeAlias)};`;
    } else if (symbol.flags & SymbolFlags.Enum) {
      text = nodes
        .map((n) => n.getText().replace(/^export\s+/, `${prefix}`))
        .join("\n");
    } else {
      throw new Error(`cannot declare ${symbol.name}`);
    }
    text = await scan(text, scope, symbol.name);
    return { name: symbol.name, scope, text: (doc ? doc + "\n" : "") + text };
  }

  // The name of an object literal element, if it has one (a spread does not), and its text.
  const nameOf = (p: ast.Node): ast.Node | undefined =>
    "name" in p ? (p.name as ast.Node | undefined) : undefined;
  const nameText = (p: ast.Node): string | undefined => {
    const name = nameOf(p);
    return name && "text" in name && typeof name.text === "string"
      ? name.text
      : undefined;
  };

  // ---- the roots -----------------------------------------------------------------------------------------------

  const unwrapDescriptor = (expr: ast.Node): Descriptor => {
    // core.propNonEnumerable(x) / propWritable / propReadOnly -> x; propGetterOnly(f) -> the result of f
    if (ast.isCallExpression(expr)) {
      const callee = expr.expression;
      const calleeName = ast.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ast.isIdentifier(callee)
          ? callee.text
          : "";
      if (/^prop(NonEnumerable|Writable|ReadOnly)$/.test(calleeName)) {
        return {
          value: expr.arguments[0],
          readonly: calleeName === "propReadOnly",
          writable: calleeName === "propWritable",
        };
      }
      if (calleeName === "propGetterOnly") {
        return { getter: expr.arguments[0], readonly: true };
      }
    }
    if (ast.isObjectLiteralExpression(expr)) {
      const get = expr.properties.find((p) => nameText(p) === "get");
      const set = expr.properties.find((p) => nameText(p) === "set");
      const value = expr.properties.find((p) => nameText(p) === "value");
      if (get) return { getter: get, readonly: !set, writable: !!set };
      if (value && ast.isPropertyAssignment(value) && value.initializer)
        return { value: value.initializer };
    }
    return { value: expr };
  };

  const literalProperties = (
    literal: ast.ObjectLiteralExpression,
  ): LiteralProperty[] => {
    const result: LiteralProperty[] = [];
    for (const p of literal.properties) {
      const key = nameOf(p);
      if (!key || key.kind === SyntaxKind.ComputedPropertyName) continue;
      const name = nameText(p);
      if (name === undefined) continue;
      if (ast.isPropertyAssignment(p)) {
        result.push({ name, expr: p.initializer });
      } else if (ast.isShorthandPropertyAssignment(p)) {
        result.push({ name, expr: p.name });
      } else if (ast.isMethodDeclaration(p)) {
        result.push({ name, expr: p });
      }
    }
    return result;
  };

  const walk = (node: ast.Node, visit: (node: ast.Node) => void) => {
    node.forEachChild((child) => {
      visit(child);
      walk(child, visit);
    });
  };

  /** The property lists of one root description (see ROOTS). */
  async function rootProperties(root: Root): Promise<RootProperty[]> {
    const sf = await program.getSourceFile(join(cfg.root, root.file));
    if (!sf) throw new Error(`no source file ${root.file}`);
    const literals: (ast.ObjectLiteralExpression & {
      unstableFeature?: string;
    })[] = [];
    if (root.variable) {
      for (const statement of sf.statements) {
        if (!ast.isVariableStatement(statement)) continue;
        for (const d of statement.declarationList.declarations) {
          if (!ast.isIdentifier(d.name) || d.name.text !== root.variable)
            continue;
          if (!d.initializer) continue;
          let init: ast.Node | undefined = d.initializer;
          if (root.initializerArgument !== undefined) {
            init = ast.isCallExpression(init)
              ? init.arguments[root.initializerArgument]
              : undefined;
          }
          if (init && ast.isObjectLiteralExpression(init)) literals.push(init);
        }
      }
    } else if (root.define) {
      walk(sf, (node) => {
        if (!ast.isCallExpression(node)) return;
        const [target, literal] = node.arguments;
        if (!target || !ast.isIdentifier(target)) return;
        if (target.text !== root.define) return;
        if (!literal || !ast.isObjectLiteralExpression(literal)) return;
        if (
          !/(defineGlobalProperties|ObjectDefineProperties)$/.test(
            node.expression.getText(),
          )
        )
          return;
        if (
          root.contains &&
          !literalProperties(literal).some((p) => p.name === root.contains)
        )
          return;
        literals.push(literal);
      });
    } else if (root.assigned) {
      walk(sf, (node) => {
        if (
          ast.isBinaryExpression(node) &&
          node.operatorToken.kind === SyntaxKind.EqualsToken &&
          ast.isElementAccessExpression(node.left) &&
          node.left.expression.getText() === root.assigned &&
          ast.isObjectLiteralExpression(node.right)
        ) {
          // `unstableIds.net` -> "net"
          literals.push(
            Object.assign(node.right, {
              unstableFeature: node.left.argumentExpression
                .getText()
                .replace(/^.*\./, ""),
            }),
          );
        }
      });
    }
    if (!literals.length)
      throw new Error(`no object literal for ${JSON.stringify(root)}`);
    return literals.flatMap((literal) =>
      literalProperties(literal).map((p) => ({
        ...p,
        unstable: literal.unstableFeature ?? root.unstable,
      })),
    );
  }

  // A member of a scope, before printing: `kind` is class | function | namespace | value.
  async function describe(
    scope: string,
    name: string,
    entry: RootProperty,
    depthName?: string,
  ): Promise<Member | undefined> {
    let descriptor = unwrapDescriptor(entry.expr);
    const { value, getter } = descriptor;
    const node = getter ?? value;
    if (!node) throw new Error(`${scope}.${name}: no value`);
    let type = await checker.getTypeAtLocation(node);
    if (!type) {
      warn(`${scope}.${name}: no type`);
      return undefined;
    }
    const symbol = await checker.getSymbolAtLocation(
      ast.isPropertyAccessExpression(node) ? node.name : node,
    );
    const docSymbols: (TsSymbol | undefined)[] = [symbol];
    if (!getter) {
      // `location.locationConstructorDescriptor`: a descriptor object defined elsewhere
      const props = new Map(
        (await checker.getPropertiesOfType(type)).map(
          (p): [string, TsSymbol] => [p.name, p],
        ),
      );
      if (
        (props.has("configurable") || props.has("enumerable")) &&
        (props.has("value") || props.has("get"))
      ) {
        // one of them is there: the condition above
        const own = props.get("value") ?? props.get("get")!;
        const ownType = await checker.getTypeOfSymbol(own);
        if (props.has("value")) {
          type = ownType;
          descriptor = { value: node };
        } else {
          const signatures = await checker.getSignaturesOfType(
            ownType,
            SignatureKind.Call,
          );
          const signature = signatures[0];
          if (!signature) throw new Error(`${scope}.${name}: no getter`);
          type = await checker.getReturnTypeOfSignature(signature);
          descriptor = {
            getter: node,
            readonly: !props.has("set"),
            writable: props.has("set"),
          };
        }
        docSymbols.push(await type.getSymbol());
      }
    }
    if (getter) {
      const signatures = await checker.getSignaturesOfType(
        type,
        SignatureKind.Call,
      );
      const returned =
        signatures[0] &&
        (await checker.getReturnTypeOfSignature(signatures[0]));
      if (!returned) {
        warn(`${scope}.${name}: no getter type`);
        return undefined;
      }
      type = returned;
    }
    return {
      scope,
      type,
      docSymbols,
      ...entry, // includes `name`
      ...descriptor,
      depthName,
    };
  }

  const isConstructor = async (type: Type) =>
    (await checker.getSignaturesOfType(type, SignatureKind.Construct)).length >
    0;

  /** Classifies a described member (recursively for namespaces) and registers the classes it declares. */
  async function classify(member: Member): Promise<Member> {
    const { type, name } = member;
    const typeSymbol = await type.getSymbol();
    if (
      member.getter === undefined &&
      (await isConstructor(type)) &&
      typeSymbol &&
      typeSymbol.flags & SymbolFlags.Class
    ) {
      member.kind = "class";
      member.symbol = typeSymbol;
      if (typeSymbol.name !== name) {
        warn(
          `${member.scope}.${name}: class ${typeSymbol.name} exported under another name`,
        );
      }
      declared.set(typeSymbol.id, member.scope);
      rootClasses.add(typeSymbol.id);
      return member;
    }
    const calls = await checker.getSignaturesOfType(type, SignatureKind.Call);
    const properties = await checker.getPropertiesOfType(type);
    if (calls.length && !member.getter) {
      member.kind = "function";
      member.signatures = calls;
      // `Deno.test.ignore`: the function's own properties become a namespace of the same name
      if (properties.length) {
        member.children = [];
        for (const p of properties) {
          const child = {
            name: p.name,
            type: await checker.getTypeOfSymbol(p),
            docSymbols: [p],
            scope: `${member.scope}.${name}`,
          };
          member.children.push(await classify(child));
        }
      }
      return member;
    }
    // an object whose members are all classes (`Deno.errors`) is a namespace
    if (
      !member.getter &&
      properties.length &&
      type.isObjectType() &&
      type.objectFlags & ObjectFlags.Anonymous &&
      !(await isConstructor(type))
    ) {
      const children: Member[] = [];
      for (const p of properties) {
        const pt = await checker.getTypeOfSymbol(p);
        children.push({
          name: p.name,
          type: pt,
          docSymbols: [p],
          scope: `${member.scope}.${name}`,
        });
      }
      let all = true;
      for (const c of children) {
        const s = await c.type.getSymbol();
        if (!(
          (await isConstructor(c.type)) &&
          s &&
          s.flags & SymbolFlags.Class
        ))
          all = false;
      }
      if (all) {
        member.kind = "namespace";
        member.children = [];
        for (const c of children) member.children.push(await classify(c));
        return member;
      }
    }
    member.kind = "value";
    return member;
  }

  async function printMember(member: Member, depth: number): Promise<string> {
    const { name, kind, scope } = member;
    const inNamespace = scope !== "global";
    const unstableTag = member.unstable
      ? [`@experimental Requires \`--unstable-${member.unstable}\`.`]
      : [];
    const doc = await docBlock(member.docSymbols ?? [], unstableTag);
    let text: string;
    if (kind === "class") {
      if (!member.symbol) throw new Error(`${scope}.${name}: no class symbol`);
      const nodes = await declarationsOf(member.symbol);
      text = await classDeclaration(member.symbol, name, nodes, scope);
    } else if (kind === "function") {
      const lines: string[] = [];
      for (const s of member.signatures ?? []) {
        const printed = await printSignature(s, SyntaxKind.FunctionDeclaration);
        lines.push(
          `${inNamespace ? "" : "declare "}${printed.replace(/^function\s*/, `function ${name}`)};`,
        );
      }
      if (member.children) {
        const inner: string[] = [];
        for (const c of member.children)
          inner.push(await printMember(c, depth + 1));
        lines.push(
          `${inNamespace ? "" : "declare "}namespace ${name} {\n${indent(inner.join("\n\n"), 1)}\n}`,
        );
      }
      text = lines.join("\n");
    } else if (kind === "namespace") {
      const inner: string[] = [];
      for (const c of member.children ?? []) {
        inner.push(await printMember(c, depth + 1));
      }
      text = `${inNamespace ? "" : "declare "}namespace ${name} {\n${indent(inner.join("\n\n"), 1)}\n}`;
    } else {
      // `Deno.exitCode` has a setter; the other members of `Deno` are read-only
      const writable = member.getter
        ? member.writable
        : !inNamespace && !member.readonly;
      const kw = writable ? (inNamespace ? "let" : "var") : "const";
      let type = member.type;
      if (kw === "var" && type.isLiteralType()) {
        type = await checker.getBaseTypeOfLiteralType(type);
      }
      text = `${inNamespace ? "" : "declare "}${kw} ${propName(name)}: ${await printType(type)};`;
    }
    if (kind !== "namespace" && !member.children)
      text = await scan(text, scope, name);
    const full = (doc ? doc + "\n" : "") + text;
    return full;
  }

  const sections = {};
  const members: Record<Scope, Map<string, Member>> = {
    deno: new Map(),
    global: new Map(),
  };
  for (const scope of SCOPES) {
    for (const root of cfg.roots[scope]) {
      for (const entry of await rootProperties(root)) {
        if (cfg.skip[scope].has(entry.name)) continue;
        const described = await describe(scope, entry.name, entry);
        if (described) members[scope].set(entry.name, described);
      }
    }
    // a member left as `undefined` is filled in later (e.g. `serve` by defineGlobalProperties)
    for (const [name, m] of [...members[scope]]) {
      if (m.type.flags & 32768 /* TypeFlags.Undefined */) {
        warn(`${scope}.${name}: only ever undefined; left out`);
        members[scope].delete(name);
      }
    }
    for (const m of members[scope].values()) await classify(m);
  }

  // print: globals first, so the named types they refer to are global
  const printed: Record<Scope, PrintedItem[]> = { global: [], deno: [] };
  for (const scope of SCOPES) {
    for (const m of [...members[scope].values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      printed[scope].push({ name: m.name, text: await printMember(m, 0) });
    }
    while (pending.length) {
      const item = pending.shift()!; // the loop condition: not empty
      const named = await declareNamed(item);
      // a nested scope (`deno.test`) has no list: it is not declared by reference
      printed[named.scope as Scope].push({
        name: named.name,
        text: named.text,
        named: true,
      });
    }
  }

  if (ambiguous.size) {
    const lines = [...ambiguous].map(
      ([name, { candidates, owners }]) =>
        `  ${name}: ${candidates.length} declarations, used by ${[...owners].join(", ")}`,
    );
    throw new Error(`ambiguous type names:\n${lines.join("\n")}`);
  }

  const byName = (a: PrintedItem, b: PrintedItem) =>
    a.name.localeCompare(b.name);
  const body: string[] = [];
  body.push(
    `// Copyright 2018-2026 the Deno authors. MIT license.

// Generated by tools/gen_types.ts from the runtime's TypeScript: do not edit.
// Regenerate it with \`tools/gen_types.ts\`; \`de-runtime types\` prints it.

/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
`,
  );
  // Set up by the bootstrap with calls the generator does not read (`ObjectSetPrototypeOf(globalThis,
  // Window.prototype)`, `defineEventHandler(globalThis, ...)`).
  printed.global.push({
    name: "addEventListener",
    text: cfg.supplement.trim(),
  });
  const globalNamed = printed.global.filter((p) => p.named).sort(byName);
  const globalMembers = printed.global.filter((p) => !p.named).sort(byName);
  body.push(
    ...globalNamed.map((p) => p.text),
    ...globalMembers.map((p) => p.text),
  );
  const denoItems = [
    ...printed.deno.filter((p) => p.named).sort(byName),
    ...printed.deno.filter((p) => !p.named).sort(byName),
  ];
  body.push(
    `/** The \`Deno\` namespace. */\ndeclare namespace Deno {\n${indent(denoItems.map((p) => p.text).join("\n\n"), 1)}\n}`,
  );
  const out = body.join("\n\n") + "\n";

  // a summary of the weak spots
  let anys = 0;
  let unknowns = 0;
  const perMember: [string, number, number][] = [];
  for (const scope of SCOPES) {
    for (const p of printed[scope]) {
      const a = (p.text.match(/\bany\b/g) ?? []).length;
      const u = (p.text.match(/\bunknown\b/g) ?? []).length;
      anys += a;
      unknowns += u;
      if (a + u)
        perMember.push([`${scope === "deno" ? "Deno." : ""}${p.name}`, a, u]);
    }
  }
  perMember.sort((x, y) => y[1] + y[2] - (x[1] + x[2]));
  if (!cfg.quiet)
    console.error(
      `gen_types: ${out.split("\n").length} lines, ${anys} \`any\`, ${unknowns} \`unknown\`; most: ` +
        perMember
          .slice(0, 8)
          .map(([n, a, u]) => `${n} (${a}/${u})`)
          .join(", "),
    );
  for (const [name, keys] of Object.entries(cfg.internal)) {
    for (const key of keys) {
      if (!usedInternal.has(`${name} ${key}`))
        throw new Error(`INTERNAL: ${name} has no member "${key}"`);
    }
  }
  void sections;
  return out;
}
