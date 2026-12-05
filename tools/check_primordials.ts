#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

// Type-aware pass of `deno-internal/prefer-primordials` (tools/bun_lint/deno_internal_plugin.ts), built on
// the TypeScript 7 API. The ESLint rule matches names and syntax; this one asks the checker which declaration
// an identifier or member resolves to, so it also sees what a name cannot tell (`u8.length`, `u8.set(...)`,
// `globalThis.Array`, a method that is not in the rule's list) and does not flag same-named members of the
// runtime's own types. Only the part that needs types lives here; the syntactic checks (`instanceof`, `in`,
// RegExp literals, descriptors) stay in the ESLint rule.
//
//   tools/check_primordials.ts [--project=<tsconfig>]   check the sources of a project (default: tsconfig.json)
//   tools/check_primordials.ts --selftest               check tools/bun_lint/fixtures/primordials against its markers
//
// What is reported (value positions only; types are skipped):
//   global    a lib global used directly (`Array`, `Math`, `isNaN`, `globalThis.Array`), unless shadowed
//   member    a method or accessor of a built-in prototype (`u8.set()`, `u8.length`, `map.get()`, ...), unless the
//             receiver is one of the runtime's Safe* types (`SafeMap`, ...); data properties (`array.length`,
//             `error.message`) are fine
//   iterate   `for...of`, spread, `yield*` or array destructuring over a built-in iterable (array, string, Map,
//             typed array, iterator...) that is not a Safe* type
// Suppress a finding with `eslint-disable-next-line deno-internal/prefer-primordials -- why` (the directive of
// the ESLint rule) or, for one only this pass makes, `// prefer-primordials-typed-ignore-next-line -- why`
// (a reason is required; one that suppresses nothing is an error).

/* eslint-disable no-console -- CLI script: stdout is its interface */

import { readFile } from "node:fs/promises";
import { API, SymbolFlags, TypeFlags } from "typescript@7.1.1-rc/async";
import type { Symbol as TsSymbol, Type } from "typescript@7.1.1-rc/async";
import * as ast from "typescript@7.1.1-rc/ast";
import { join, ROOT_PATH } from "./util.ts";
import { HINT, MSG } from "./bun_lint/deno_internal_plugin.ts";

const { SyntaxKind } = ast;

interface Finding {
  file: string;
  line: number;
  column: number;
  kind: string;
  message: string;
}

interface Member {
  node: ast.Node;
  receiver: ast.Node;
  name: ast.Node;
  handled?: boolean;
}

interface Iteration {
  node: ast.Node;
  iterated: ast.Node;
}

const LIB_FILE = /\/lib\.[^/]*\.d\.ts$/;

// Globals that are not a pollution surface.
const ALLOWED_GLOBALS = new Set(["globalThis", "undefined", "NaN", "Infinity"]);

const TYPED_ARRAYS = [
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
];

// Interfaces of the lib whose members are looked up on the (patchable) prototype chain.
const PROTOTYPE_OWNERS = new Set([
  "Array",
  "ReadonlyArray",
  "String",
  "Number",
  "Boolean",
  "BigInt",
  "Symbol",
  "Object",
  "Function",
  "CallableFunction",
  "NewableFunction",
  "Date",
  "RegExp",
  "Map",
  "ReadonlyMap",
  "Set",
  "ReadonlySet",
  "WeakMap",
  "WeakSet",
  "WeakRef",
  "FinalizationRegistry",
  "Promise",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "ArrayBufferView",
  "Iterator",
  "IteratorObject",
  "AsyncIterator",
  "AsyncIteratorObject",
  "Generator",
  "AsyncGenerator",
  "ArrayIterator",
  "MapIterator",
  "SetIterator",
  "StringIterator",
  "RegExpStringIterator",
  "IterableIterator",
  "IteratorObject",
  ...TYPED_ARRAYS,
]);

// The lib declares these accessors as properties, so a flag check cannot tell them from data properties.
// `array.length`, `string.length`, `error.message` and `regexp.lastIndex` are own data properties: not listed.
const ACCESSORS = new Map<string, string[]>([
  ["ArrayBuffer", ["byteLength", "maxByteLength", "resizable", "detached"]],
  ["SharedArrayBuffer", ["byteLength", "maxByteLength", "growable"]],
  ["DataView", ["buffer", "byteLength", "byteOffset"]],
  ["ArrayBufferView", ["buffer", "byteLength", "byteOffset"]],
  ["Symbol", ["description"]],
  ["Map", ["size"]],
  ["ReadonlyMap", ["size"]],
  ["Set", ["size"]],
  ["ReadonlySet", ["size"]],
  [
    "RegExp",
    [
      "flags",
      "source",
      "global",
      "ignoreCase",
      "multiline",
      "sticky",
      "unicode",
      "dotAll",
      "hasIndices",
      "unicodeSets",
    ],
  ],
  ...TYPED_ARRAYS.map((name): [string, string[]] => [
    name,
    ["length", "buffer", "byteLength", "byteOffset"],
  ]),
]);

const IGNORE_TYPED = /prefer-primordials-typed-ignore-next-line\b(.*)/;
const IGNORE_ESLINT_NEXT =
  /eslint-disable-next-line\b[^\n]*deno-internal\/prefer-primordials/;
const IGNORE_ESLINT_LINE =
  /eslint-disable-line\b[^\n]*deno-internal\/prefer-primordials/;

const isLibPath = (path: string) => LIB_FILE.test(path);
// A type of the runtime (`SafeMap`, `SafeArrayIterator`, ...): named Safe*, declared outside the lib.
const isSafeName = (name: string) => /^Safe[A-Z]/.test(name);

function lineStarts(text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++)
    if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

function positionOf(starts: number[], pos: number) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, column: pos - starts[lo]! };
}

/** Whether the value at `node` is read as a value (not as a type or a declaration name). */
function isTypePosition(node: ast.Node): boolean {
  for (let n: ast.Node | undefined = node; n; n = n.parent) {
    if (ast.isTypeNode(n)) return true;
    switch (n.kind) {
      case SyntaxKind.InterfaceDeclaration:
      case SyntaxKind.TypeAliasDeclaration:
        return true;
      case SyntaxKind.HeritageClause:
        if ((n as ast.HeritageClause).token === SyntaxKind.ImplementsKeyword)
          return true;
        break;
    }
  }
  return false;
}

async function checkProject(projectPath: string): Promise<Finding[]> {
  const projectDir = projectPath.slice(0, projectPath.lastIndexOf("/"));
  const api = new API({ cwd: projectDir });
  try {
    const snapshot = await api.createSnapshot({ openProjects: [projectPath] });
    const project = snapshot.getConfiguredProject(projectPath);
    if (!project) throw new Error(`no project opened for ${projectPath}`);
    const { checker, program } = project;

    const parentNames = new Map<number, string>(); // symbol id -> name of the parent symbol, "" for a global
    const parentName = async (symbol: TsSymbol) => {
      let name = parentNames.get(symbol.id);
      if (name === undefined) {
        name = (await symbol.getParent())?.name ?? "";
        parentNames.set(symbol.id, name);
      }
      return name;
    };
    const isLibSymbol = (symbol: TsSymbol) =>
      symbol.declarations.length > 0 &&
      symbol.declarations.every((d) => isLibPath(d.path));

    // Is `type` (every member of a union) one of the runtime's Safe* types?
    const isSafeType = async (type: Type): Promise<boolean> => {
      if (type.isUnionType() || type.isIntersectionType()) {
        const members = (await type.getTypes()) ?? [];
        return (
          members.length > 0 &&
          (await Promise.all(members.map(isSafeType))).every(Boolean)
        );
      }
      const symbol = await type.getSymbol();
      return !!symbol && isSafeName(symbol.name) && !isLibSymbol(symbol);
    };
    // Is `type` (or a member of a union) a built-in iterable that has no Safe* stand-in in sight?
    const isBuiltinIterable = async (type: Type): Promise<boolean> => {
      if (type.isUnionType()) {
        const members = (await type.getTypes()) ?? [];
        return (await Promise.all(members.map(isBuiltinIterable))).some(
          Boolean,
        );
      }
      if (type.flags & TypeFlags.StringLike) return true;
      if (type.isTupleType()) return true;
      const symbol = await type.getSymbol();
      return !!symbol && isLibSymbol(symbol) && !isSafeName(symbol.name);
    };

    const sources = (await program.getSourceFileNames()).filter(
      (name) =>
        name.startsWith(projectDir + "/") &&
        !name.endsWith(".d.ts") &&
        !name.includes("/node_modules/"),
    );

    const findings: Finding[] = [];
    for (const fileName of sources) {
      const sourceFile = await program.getSourceFile(fileName);
      if (!sourceFile) continue;
      const text = sourceFile.text;
      const starts = lineStarts(text);
      const lines = text.split("\n");

      const members: Member[] = []; // { node, receiver, name }
      const identifiers: ast.Identifier[] = [];
      const iterations: Iteration[] = []; // { node, iterated }
      (function walk(node: ast.Node): void {
        if (
          ast.isTypeNode(node) ||
          node.kind === SyntaxKind.InterfaceDeclaration ||
          node.kind === SyntaxKind.TypeAliasDeclaration
        ) {
          return;
        }
        // Each case narrows `node` by its kind (`Node` is not a discriminated union).
        switch (node.kind) {
          case SyntaxKind.Identifier:
            identifiers.push(node as ast.Identifier);
            break;
          case SyntaxKind.PropertyAccessExpression: {
            const access = node as ast.PropertyAccessExpression;
            members.push({
              node,
              receiver: access.expression,
              name: access.name,
            });
            break;
          }
          case SyntaxKind.ElementAccessExpression: {
            const access = node as ast.ElementAccessExpression;
            if (
              ast.isStringLiteral(access.argumentExpression) ||
              ast.isNoSubstitutionTemplateLiteral(access.argumentExpression)
            ) {
              members.push({
                node,
                receiver: access.expression,
                name: access.argumentExpression,
              });
            }
            break;
          }
          case SyntaxKind.ForOfStatement: {
            const { expression } = node as ast.ForOfStatement;
            iterations.push({ node: expression, iterated: expression });
            break;
          }
          case SyntaxKind.SpreadElement:
            // Object spreads copy own properties and do not iterate.
            if (node.parent.kind !== SyntaxKind.ObjectLiteralExpression) {
              iterations.push({
                node,
                iterated: (node as ast.SpreadElement).expression,
              });
            }
            break;
          case SyntaxKind.YieldExpression: {
            const { asteriskToken, expression } = node as ast.YieldExpression;
            if (asteriskToken && expression)
              iterations.push({ node, iterated: expression });
            break;
          }
          case SyntaxKind.VariableDeclaration: {
            const { initializer, name } = node as ast.VariableDeclaration;
            if (initializer && name.kind === SyntaxKind.ArrayBindingPattern) {
              iterations.push({ node, iterated: initializer });
            }
            break;
          }
        }
        node.forEachChild(walk);
      })(sourceFile);

      const fileFindings: Finding[] = [];
      const report = (
        node: ast.Node,
        kind: string,
        message: string,
        hint: string,
      ) => {
        const pos = node.getStart(sourceFile);
        const { line, column } = positionOf(starts, pos);
        fileFindings.push({
          file: fileName,
          line,
          column,
          kind,
          message: `${message}. ${hint}`,
        });
      };

      // 1. Globals: identifiers whose symbol is a lib global.
      const valueIdentifiers = identifiers.filter((id) => !isTypePosition(id));
      const idSymbols = valueIdentifiers.length
        ? await checker.getSymbolAtLocation(valueIdentifiers)
        : [];
      for (let i = 0; i < valueIdentifiers.length; i++) {
        const symbol = idSymbols[i];
        const id = valueIdentifiers[i]!;
        if (!symbol || ALLOWED_GLOBALS.has(symbol.name) || !isLibSymbol(symbol))
          continue;
        if (
          !(
            symbol.flags &
            (SymbolFlags.Variable | SymbolFlags.Function | SymbolFlags.Class)
          )
        )
          continue;
        // `obj.parseInt`: the member name, not a global (members are rule 2's).
        if (ast.isPropertyAccessExpression(id.parent) && id.parent.name === id)
          continue;
        if ((await parentName(symbol)) !== "") continue;
        report(id, "global", MSG.GlobalIntrinsic, HINT.GlobalIntrinsic);
      }
      // `globalThis.Array` resolves to the lib global too, through the property name.
      for (const m of members) {
        if (
          ast.isIdentifier(m.receiver) &&
          m.receiver.text === "globalThis" &&
          ast.isIdentifier(m.name)
        ) {
          const symbol =
            (await checker.getSymbolAtLocation(m.name)) ?? undefined;
          if (
            symbol &&
            isLibSymbol(symbol) &&
            !ALLOWED_GLOBALS.has(symbol.name) &&
            symbol.flags &
              (SymbolFlags.Variable | SymbolFlags.Function | SymbolFlags.Class)
          ) {
            report(m.node, "global", MSG.GlobalIntrinsic, HINT.GlobalIntrinsic);
            m.handled = true;
          }
        }
      }

      // 2. Members of built-in prototypes.
      const candidates = members.filter(
        (m) => !m.handled && !isTypePosition(m.node),
      );
      const memberSymbols = candidates.length
        ? await checker.getSymbolAtLocation(candidates.map((m) => m.name))
        : [];
      for (let i = 0; i < candidates.length; i++) {
        const symbol = memberSymbols[i];
        if (!symbol || !isLibSymbol(symbol)) continue;
        const owner = await parentName(symbol);
        if (!PROTOTYPE_OWNERS.has(owner)) continue;
        const isMethod = !!(symbol.flags & SymbolFlags.Method);
        const isAccessor =
          !!(symbol.flags & SymbolFlags.Accessor) ||
          !!ACCESSORS.get(owner)?.includes(symbol.name);
        if (!isMethod && !isAccessor) continue;
        // Assigning to an accessor property does not read the prototype chain's getter.
        const candidate = candidates[i]!;
        const parent = candidate.node.parent;
        if (
          !isMethod &&
          ast.isBinaryExpression(parent) &&
          parent.left === candidate.node &&
          parent.operatorToken.kind === SyntaxKind.EqualsToken
        ) {
          continue;
        }
        const receiverType = await checker.getTypeAtLocation(
          candidate.receiver,
        );
        if (receiverType && (await isSafeType(receiverType))) continue;
        report(
          candidate.node,
          "member",
          MSG.GlobalIntrinsic,
          HINT.GlobalIntrinsic,
        );
      }

      // 3. Iteration protocol.
      const iterated = iterations.filter((it) => !isTypePosition(it.node));
      const iteratedTypes = iterated.length
        ? await checker.getTypeAtLocation(iterated.map((it) => it.iterated))
        : [];
      for (let i = 0; i < iterated.length; i++) {
        const type = iteratedTypes[i];
        if (!type || !(await isBuiltinIterable(type))) continue;
        report(iterated[i]!.node, "iterate", MSG.Iterator, HINT.SafeIterator);
      }

      // Suppression directives.
      const usedTyped = new Set();
      for (const f of fileFindings) {
        const same = lines[f.line] ?? "";
        const prev = f.line > 0 ? (lines[f.line - 1] ?? "") : "";
        const typedPrev = IGNORE_TYPED.test(prev) ? f.line - 1 : -1;
        if (IGNORE_ESLINT_LINE.test(same) || IGNORE_ESLINT_NEXT.test(prev))
          continue;
        if (typedPrev >= 0) {
          usedTyped.add(typedPrev);
          continue;
        }
        findings.push(f);
      }
      lines.forEach((line, index) => {
        const match = IGNORE_TYPED.exec(line);
        if (!match || !line.trimStart().startsWith("//")) return;
        const where = {
          file: fileName,
          line: index,
          column: line.indexOf("prefer-primordials-typed-ignore-next-line"),
          kind: "directive",
        };
        if (!/^\s*--\s+\S/.test(match[1] ?? "")) {
          findings.push({
            ...where,
            message: "Add a reason to the directive: `-- why it is needed`",
          });
        } else if (!usedTyped.has(index)) {
          findings.push({
            ...where,
            message:
              "Unused prefer-primordials-typed-ignore-next-line directive",
          });
        }
      });
    }
    return findings;
  } finally {
    await api.close();
  }
}

function format(finding: Finding, base: string) {
  const rel = finding.file.startsWith(base + "/")
    ? finding.file.slice(base.length + 1)
    : finding.file;
  return `${rel}:${finding.line + 1}:${finding.column + 1}  [${finding.kind}] ${finding.message}`;
}

async function selftest() {
  const dir = join(ROOT_PATH, "tools/bun_lint/fixtures/primordials");
  const findings = await checkProject(join(dir, "tsconfig.json"));
  const got = new Set(
    findings.map(
      (f) => `${f.file.slice(dir.length + 1)}:${f.line + 1}:${f.kind}`,
    ),
  );
  const expected = new Set<string>();
  for (const name of await Array.fromAsync(
    new Bun.Glob("*.ts").scan({ cwd: dir }),
  )) {
    if (name.endsWith(".d.ts")) continue;
    const lines = (await readFile(join(dir, name), "utf8")).split("\n");
    lines.forEach((line, i) => {
      const m = /\/\/ expect: (\w+)\s*$/.exec(line);
      if (m) expected.add(`${name}:${i + 1}:${m[1]}`);
    });
  }
  let failed = false;
  for (const key of expected) {
    if (!got.has(key)) {
      console.error(`selftest failed: missing ${key}`);
      failed = true;
    }
  }
  for (const key of got) {
    if (!expected.has(key)) {
      console.error(`selftest failed: unexpected ${key}`);
      failed = true;
    }
  }
  if (expected.size === 0) {
    console.error("selftest failed: no expectations found");
    failed = true;
  }
  if (failed) process.exit(1);
  console.log(`selftest ok (${expected.size} expected findings)`);
}

async function main() {
  const args = Bun.argv.slice(2);
  if (args.includes("--selftest")) return selftest();
  const projectArg = args.find((a) => a.startsWith("--project="));
  const projectPath = projectArg
    ? projectArg.slice("--project=".length)
    : join(ROOT_PATH, "tsconfig.json");
  const findings = await checkProject(projectPath);
  const base = projectPath.slice(0, projectPath.lastIndexOf("/"));
  findings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
  );
  for (const f of findings) console.log(format(f, base));
  if (findings.length) {
    console.error(
      `\n${findings.length} type-aware prefer-primordials finding(s)`,
    );
    process.exit(1);
  }
  console.log("prefer-primordials (typed): ok");
}

await main();
