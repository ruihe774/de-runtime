#!/usr/bin/env node
// Smoke test for the TypeScript 7.1 JS API.
//
// Run with the current directory inside a project that has typescript@7.1 installed (`typescript` is resolved from the cwd):
//   node <skill>/scripts/smoke-test.mjs                          # hermetic: an in-memory two-file project
//   node <skill>/scripts/smoke-test.mjs /abs/path/tsconfig.json  # a real project: diagnostics + first function's type
//
// Exit code 0 = the API works end to end. Otherwise the printed error says which layer failed.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Bare imports would resolve relative to this file (in the skill folder, no node_modules): resolve from the cwd instead.
const requireFromCwd = createRequire(path.join(process.cwd(), "noop.js"));
const importFromCwd = (specifier) =>
  import(pathToFileURL(requireFromCwd.resolve(specifier)).href);

let version, sync, ast, fsmod;
try {
  version = requireFromCwd("typescript").version;
} catch (e) {
  console.error(
    "FAIL: no `typescript` package resolvable from",
    process.cwd(),
    "-",
    e.message,
  );
  process.exit(2);
}
console.log("typescript version:", version);
try {
  sync = await importFromCwd("typescript/sync");
  ast = await importFromCwd("typescript/ast");
  fsmod = await importFromCwd("typescript/fs");
} catch (e) {
  console.error("FAIL: could not import typescript/sync|ast|fs:", e.message);
  if (/^7\.0\./.test(version))
    console.error(
      "typescript 7.0 only has the old typescript/unstable/* paths: see references/migrating-from-7.0.md",
    );
  else if (!/^7\./.test(version))
    console.error(
      "This is not TypeScript 7; the 7.x API does not exist in it.",
    );
  process.exit(2);
}
if (!/^7\.1\./.test(version))
  console.error(
    `WARNING: this skill was written for 7.1.x; found ${version}. Re-check claims against node_modules/typescript/dist/**/*.d.ts.`,
  );

const { API, DiagnosticCategory } = sync;
const { isFunctionDeclaration, formatSyntaxKind } = ast;
const realTsconfig = process.argv[2];
const projectPath = realTsconfig
  ? path.resolve(realTsconfig)
  : "/p/tsconfig.json";
const api = new API({ cwd: path.dirname(projectPath) });
try {
  const snapshot = api.createSnapshot({
    openProjects: [projectPath],
    ...(realTsconfig
      ? {}
      : {
          fileSystem: fsmod.createFileSystemWithLib([
            [
              "/p/tsconfig.json",
              JSON.stringify({ compilerOptions: { strict: true } }),
            ],
            [
              "/p/src/a.ts",
              "/** Adds. */\nexport function add(a: number, b: number): number { return a + b }\nexport const bad: string = add(1, 2);\n",
            ],
          ]),
        }),
  });
  const project = snapshot.getConfiguredProject(projectPath);
  if (!project)
    throw new Error(
      `project not loaded: ${projectPath} (missing or unreadable tsconfig?)`,
    );
  const { program, checker } = project;
  const roots = program.getRootFileNames();
  console.log(
    "project:",
    project.configFileName,
    "| root files:",
    roots.length,
  );
  const diags = program.getSemanticDiagnostics();
  console.log("semantic diagnostics:", diags.length);
  for (const d of diags.slice(0, 5))
    console.log(
      `  ${d.fileName ?? "<global>"} @${d.pos} TS${d.code} ${DiagnosticCategory[d.category]}: ${d.text}`,
    );

  let shown = false;
  for (const root of roots) {
    const sf = program.getSourceFile(root);
    sf?.forEachChild(function visit(node) {
      if (shown) return;
      if (isFunctionDeclaration(node) && node.name) {
        const sym = checker.getSymbolAtLocation(node.name);
        console.log(
          `function ${node.name.text}:`,
          sym
            ? checker.typeToString(checker.getTypeOfSymbol(sym))
            : "<no symbol>",
          `(${formatSyntaxKind(node.kind)})`,
        );
        shown = true;
      }
      node.forEachChild(visit);
    });
    if (shown) break;
  }
  if (!shown)
    console.log(
      "(no function declaration in the root files; fine for a real project)",
    );
  console.log(
    "printer:",
    api.printer.printNode(ast.factory.createIdentifier("ok")),
  );
  if (!realTsconfig && diags.length !== 1)
    throw new Error(
      `expected exactly 1 diagnostic in the built-in project, got ${diags.length}`,
    );
  console.log("OK");
} catch (e) {
  console.error("FAIL:", (e && e.stack) || e);
  process.exitCode = 1;
} finally {
  api.close();
}
