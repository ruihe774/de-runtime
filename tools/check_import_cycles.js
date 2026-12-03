#!/usr/bin/env -S deno run --allow-read --no-config
// Copyright 2018-2026 the Deno authors. MIT license.

// deno-lint-ignore-file no-console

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
//   deno run --allow-read --no-config tools/check_import_cycles.js
import { join, ROOT_PATH } from "./util.js";

// `ext:<crate>/*` -> directory, from the `paths` of tsconfig.json.
const tsconfig = Deno.readTextFileSync(join(ROOT_PATH, "tsconfig.json"));
const prefixes = new Map();
for (
  const m of tsconfig.matchAll(/"(ext:[a-z_]+)\/\*":\s*\["\.\/([^*]+)\*"\]/g)
) {
  prefixes.set(m[1], m[2]);
}

function* walk(dir) {
  for (const entry of Deno.readDirSync(join(ROOT_PATH, dir))) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      yield* walk(path);
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      yield path;
    }
  }
}

function resolve(specifier) {
  const m = specifier.match(/^(ext:[a-z_]+)\/(.+)$/);
  const dir = m && prefixes.get(m[1]);
  if (dir === undefined) return undefined; // ext:core/*, ext:deno_features/*
  const path = dir + m[2].replace(/\.js$/, ".ts");
  return path;
}

const files = [...walk("ext"), ...walk("runtime/js")];
const known = new Set(files);
const graph = new Map();
const importRe =
  /^(?:import|export)\s+(?!type\b)(?:[^;]*?\sfrom\s+)?"([^"]+)"/gms;
for (const file of files) {
  const source = Deno.readTextFileSync(join(ROOT_PATH, file));
  const deps = [];
  for (const m of source.matchAll(importRe)) {
    const dep = resolve(m[1]);
    if (dep === undefined) continue;
    if (!known.has(dep)) {
      console.error(`${file}: cannot resolve "${m[1]}" (${dep})`);
      Deno.exit(1);
    }
    deps.push(dep);
  }
  graph.set(file, deps);
}

// Tarjan's strongly connected components.
let index = 0;
const indices = new Map();
const lowlinks = new Map();
const stack = [];
const onStack = new Set();
const cycles = [];
function visit(v) {
  indices.set(v, index);
  lowlinks.set(v, index++);
  stack.push(v);
  onStack.add(v);
  for (const w of graph.get(v)) {
    if (!indices.has(w)) {
      visit(w);
      lowlinks.set(v, Math.min(lowlinks.get(v), lowlinks.get(w)));
    } else if (onStack.has(w)) {
      lowlinks.set(v, Math.min(lowlinks.get(v), indices.get(w)));
    }
  }
  if (lowlinks.get(v) === indices.get(v)) {
    const component = [];
    let w;
    do {
      w = stack.pop();
      onStack.delete(w);
      component.push(w);
    } while (w !== v);
    if (component.length > 1 || graph.get(v).includes(v)) {
      cycles.push(component.sort());
    }
  }
}
for (const file of files) if (!indices.has(file)) visit(file);

if (cycles.length > 0) {
  console.error("import cycles between runtime modules:");
  for (const cycle of cycles) console.error(`  ${cycle.join(" <-> ")}`);
  Deno.exit(1);
}
console.log(`no import cycles in ${files.length} modules`);
