#!/usr/bin/env -S bun run
// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable no-console -- CLI script: stdout is its interface */

// Checks that the static imports between the runtime's own TypeScript modules
// (`ext/`, `runtime/js/`) form a DAG.
//
// ES modules may be cyclic, but an import cycle makes the evaluation order
// depend on which module of the cycle is reached first, and a binding read at
// module level from a module that has not run yet is a TDZ error. Break a
// cycle by moving the shared piece to a leaf module (see
// ext/web/00_inspect_proxy.ts) or by registering from the importing side (see
// `setMessagePortPrototype` in ext/web/02_event.ts).
//
//   tools/check_import_cycles.ts [--selftest]
//
// Relative imports are resolved against the importing file; type-only imports
// (`import type`, `export type`, and braces holding only `type X` specifiers)
// are erased and not counted.
import { readdirSync, readFileSync } from "node:fs";
import { join, ROOT_PATH } from "./util.ts";

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT_PATH, dir), {
    withFileTypes: true,
  })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      yield* walk(path);
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      yield path;
    }
  }
}

/** Resolves `specifier` imported by `importer` to a repo-relative path. */
export function resolve(
  specifier: string,
  importer: string,
  prefixes: Map<string, string>,
): string | undefined {
  let path: string;
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const parts = importer.split("/").slice(0, -1);
    for (const part of specifier.split("/")) {
      if (part === "." || part === "") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    path = parts.join("/");
  } else {
    const m = specifier.match(/^(ext:[a-z_]+)\/(.+)$/);
    const dir = m ? prefixes.get(m[1]!) : undefined;
    if (dir === undefined) return undefined; // ext:core/*, ext:deno_features/*
    path = dir + m![2];
  }
  return path.replace(/\.js$/, ".ts");
}

const importRe =
  /^(import|export)\s+(type\s+)?(?:([^;"]*?)\s+from\s+)?"([^"]+)"/gms;

/** The specifiers of the runtime (not type-only) imports of `source`. */
export function runtimeImports(source: string): string[] {
  const specifiers: string[] = [];
  for (const m of source.matchAll(importRe)) {
    const [, , typeOnly, clause, specifier] = m;
    if (typeOnly) continue;
    const braces = clause?.trim().match(/^\{([^}]*)\}$/);
    if (braces) {
      const names = braces[1]!
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      if (names.length > 0 && names.every((n) => /^type\s/.test(n))) continue;
    }
    specifiers.push(specifier!);
  }
  return specifiers;
}

/** Strongly connected components of size > 1 (or self loops), Tarjan. */
export function findCycles(graph: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  function visit(v: string): void {
    indices.set(v, index);
    lowlinks.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v)!) {
      if (!indices.has(w)) {
        visit(w);
        lowlinks.set(v, Math.min(lowlinks.get(v)!, lowlinks.get(w)!));
      } else if (onStack.has(w)) {
        lowlinks.set(v, Math.min(lowlinks.get(v)!, indices.get(w)!));
      }
    }
    if (lowlinks.get(v) === indices.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1 || graph.get(v)!.includes(v)) {
        cycles.push(component.sort());
      }
    }
  }
  for (const file of graph.keys()) if (!indices.has(file)) visit(file);
  return cycles;
}

/** Builds the graph of `sources` (path -> text); throws on unresolvable imports. */
export function buildGraph(
  sources: Map<string, string>,
  prefixes: Map<string, string>,
): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const [file, source] of sources) {
    const deps: string[] = [];
    for (const specifier of runtimeImports(source)) {
      const dep = resolve(specifier, file, prefixes);
      if (dep === undefined) continue;
      if (!sources.has(dep)) {
        throw new Error(`${file}: cannot resolve "${specifier}" (${dep})`);
      }
      deps.push(dep);
    }
    graph.set(file, deps);
  }
  return graph;
}

function selftest() {
  const prefixes = new Map([["ext:x", "ext/x/"]]);
  const check = (cond: boolean, what: string) => {
    if (!cond) {
      console.error(`selftest failed: ${what}`);
      process.exit(1);
    }
  };
  const cyclesOf = (files: Record<string, string>) =>
    findCycles(buildGraph(new Map(Object.entries(files)), prefixes));
  check(
    cyclesOf({
      "ext/x/a.ts": 'import { b } from "./b.ts";',
      "ext/x/b.ts": 'import { a } from "ext:x/a.js";',
    }).length === 1,
    "relative + ext: cycle",
  );
  check(
    cyclesOf({
      "ext/x/a.ts": 'import { b } from "./sub/b.ts";',
      "ext/x/sub/b.ts": 'import { a } from "../a.ts";',
    }).length === 1,
    "parent-relative cycle",
  );
  check(
    cyclesOf({
      "ext/x/a.ts": 'import type { b } from "./b.ts";',
      "ext/x/b.ts": 'import { type a } from "./a.ts";',
    }).length === 0,
    "type-only imports are erased",
  );
  check(
    cyclesOf({
      "ext/x/a.ts": 'export type { b } from "./b.ts";',
      "ext/x/b.ts": 'import { type a, type c } from "./a.ts";',
    }).length === 0,
    "type-only re-export and several inline type specifiers",
  );
  check(
    cyclesOf({
      "ext/x/a.ts": 'import { b } from "./b.ts";',
      "ext/x/b.ts": 'import { type a, c } from "./a.ts";',
    }).length === 1,
    "mixed specifiers keep the runtime edge",
  );
  check(
    cyclesOf({ "ext/x/a.ts": 'import "./a.ts";' }).length === 1,
    "self import",
  );
  check(
    cyclesOf({
      "ext/x/a.ts": 'import { b } from "./b.ts";',
      "ext/x/b.ts": "export const b = 1;",
    }).length === 0,
    "acyclic",
  );
  console.log("selftest ok");
}

if (import.meta.main) {
  if (Bun.argv.slice(2).includes("--selftest")) {
    selftest();
  } else {
    // `ext:<crate>/*` -> directory, from the `paths` of tsconfig.json.
    const tsconfig = readFileSync(join(ROOT_PATH, "tsconfig.json"), "utf8");
    const prefixes = new Map<string, string>();
    for (const m of tsconfig.matchAll(
      /"(ext:[a-z_]+)\/\*":\s*\["\.\/([^*]+)\*"\]/g,
    )) {
      prefixes.set(m[1]!, m[2]!);
    }
    const sources = new Map<string, string>();
    for (const file of [...walk("ext"), ...walk("runtime/js")]) {
      sources.set(file, readFileSync(join(ROOT_PATH, file), "utf8"));
    }
    let graph;
    try {
      graph = buildGraph(sources, prefixes);
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
    const cycles = findCycles(graph);
    if (cycles.length > 0) {
      console.error("import cycles between runtime modules:");
      for (const cycle of cycles) console.error(`  ${cycle.join(" <-> ")}`);
      process.exit(1);
    }
    console.log(`no import cycles in ${sources.size} modules`);
  }
}
