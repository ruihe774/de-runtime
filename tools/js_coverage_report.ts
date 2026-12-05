#!/usr/bin/env bun
// Turn the V8 coverage of the runtime's own JS (the `ext:` scripts) into lcov.
//
// The runtime's JS is baked into the V8 startup snapshot, where `--coverage`
// cannot see it. A build without the snapshot evaluates it when each runtime
// is created and starts collecting before that:
//
//   cargo build -p de-runtime --features no-snapshot
//   target/debug/de-runtime run --coverage=<dir> script.js     (any number of runs)
//   tools/js_coverage_report.ts <dir> [out.lcov]
//
// <dir> holds the V8 JSON (one file per script and process) and ext-src/, the
// transpiled code and source map of every `ext:` module (written by that build).
// V8's offsets are in the transpiled code; the source maps take them back to
// the .ts files. Modules that no run loaded (they are loaded lazily) count as
// not covered, from the lines their source map has code on.
//
// A source line is not covered when all the code on it is in ranges V8 counted
// zero times (a function that never ran, a branch never taken that spans the whole
// line), the rule c8 applies. Otherwise its count is the highest count of the code
// on it, so a line that ran but holds a callback nobody called is covered. Several
// runs add up per line.
/* eslint-disable no-console -- CLI script: stdout is its interface */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const root = join(import.meta.dir, "..");

/** V8's coverage of one script (`Profiler.ScriptCoverage`), as the runtime writes it. */
interface V8Range {
  startOffset: number;
  endOffset: number;
  count: number;
}
interface V8Function {
  functionName: string;
  ranges: [V8Range, ...V8Range[]];
}
interface V8ScriptCoverage {
  url: string;
  functions: V8Function[];
}
/** A mapping of a generated line: [generated column, original line (0-based)]. */
type Segment = [column: number, line: number];

// --- specifier -> source file --------------------------------------------
// The `esm = [ dir "js", "ext:x/a.js" = "a.ts", ... ]` lists of the extensions.
function crateDir(file: string): string {
  let d = dirname(file);
  while (!existsSync(join(d, "Cargo.toml"))) d = dirname(d);
  return d;
}
function rustFiles(d: string, out: string[] = []): string[] {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) {
      if (
        !["target", "node_modules", "tests", "subprocess_windows"].includes(
          e.name,
        )
      )
        rustFiles(p, out);
    } else if (e.name.endsWith(".rs")) out.push(p);
  }
  return out;
}
const sources = new Map<string, string>(); // specifier -> path relative to the repository
for (const rs of [
  ...rustFiles(join(root, "ext")),
  ...rustFiles(join(root, "runtime")),
]) {
  const text = readFileSync(rs, "utf8");
  for (const list of text.matchAll(/\besm\s*=\s*\[([^\]]*)\]/g)) {
    const dir = list[1]!.match(/\bdir\s+"([^"]*)"/)?.[1] ?? "";
    for (const m of list[1]!.matchAll(/"(ext:[^"]+)"\s*=\s*"([^"]+)"/g)) {
      sources.set(m[1]!, relative(root, join(crateDir(rs), dir, m[2]!)));
    }
  }
  // `ext:runtime_main/js/99_main.js`, loaded from the crate directory.
  for (const m of text.matchAll(
    /"(ext:[^"]+)",\s*concat!\(env!\("CARGO_MANIFEST_DIR"\),\s*"\/([^"]+)"\)/g,
  )) {
    sources.set(m[1]!, relative(root, join(crateDir(rs), m[2]!)));
  }
}
function sourceFor(specifier: string): string | null {
  // ext:core/*.js are plain files of libs/core, evaluated as they are.
  const file = specifier.startsWith("ext:core/")
    ? join("libs/core", basename(specifier))
    : sources.get(specifier);
  return file && existsSync(join(root, file)) ? file : null;
}

// --- source map -> the original line of every piece of generated code ------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeMappings(mappings: string): Segment[][] {
  const lines: Segment[][] = []; // per generated line: [generated column, original line]
  let srcLine = 0;
  for (const line of mappings.split(";")) {
    const segs: Segment[] = [];
    let genCol = 0;
    for (const seg of line.split(",")) {
      if (!seg) continue;
      const vals: number[] = [];
      let shift = 0;
      let value = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          vals.push(value & 1 ? -(value >> 1) : value >> 1);
          shift = 0;
          value = 0;
        }
      }
      genCol += vals[0]!;
      if (vals.length >= 4) {
        srcLine += vals[2]!;
        segs.push([genCol, srcLine]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

// A count for every character of the script; inner ranges override outer ones.
function countsFor(length: number, functions: V8Function[]): Int32Array {
  const counts = new Int32Array(length).fill(-1);
  const ranges = functions.flatMap((f) => f.ranges);
  ranges.sort(
    (a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset,
  );
  for (const r of ranges)
    counts.fill(r.count, r.startOffset, Math.min(r.endOffset, length));
  return counts;
}

// --- read the run ----------------------------------------------------------
const dir = process.argv[2];
const outPath = process.argv[3] ?? join(dir ?? ".", "js.lcov");
if (!dir) throw new Error("usage: js_coverage_report.js <dir> [out.lcov]");

let unreadable = 0;
const runs = new Map<string, V8ScriptCoverage[]>(); // specifier -> [V8 script coverage]
for (const f of readdirSync(dir)) {
  if (!f.endsWith(".json")) continue;
  let script: V8ScriptCoverage;
  try {
    script = JSON.parse(readFileSync(join(dir, f), "utf8")) as V8ScriptCoverage;
  } catch {
    unreadable++; // a process killed while it wrote its coverage
    continue;
  }
  if (!script.url.startsWith("ext:")) continue;
  if (!runs.has(script.url)) runs.set(script.url, []);
  runs.get(script.url)!.push(script);
}
const transpiled = new Map<string, [code: string, map: string]>(); // specifier -> [code file, map file]
const srcDir = join(dir, "ext-src");
if (existsSync(srcDir)) {
  for (const f of readdirSync(srcDir)) {
    if (!f.endsWith(".js.map")) continue;
    let spec: string | undefined;
    try {
      spec = (
        JSON.parse(readFileSync(join(srcDir, f), "utf8")) as {
          sources?: string[];
        }
      ).sources?.[0];
    } catch {
      continue;
    }
    if (spec)
      transpiled.set(spec, [join(srcDir, f.slice(0, -4)), join(srcDir, f)]);
  }
}

const lcov: string[] = [];
const skipped: string[] = [];
let totalLines = 0;
let hitLines = 0;
let unloaded = 0;
for (const specifier of [
  ...new Set([...runs.keys(), ...transpiled.keys()]),
].sort()) {
  const src = sourceFor(specifier);
  const t = transpiled.get(specifier);
  if (!src) {
    skipped.push(`${specifier} (no source file)`);
    continue;
  }
  let code: string, segsByLine: Segment[][];
  if (t) {
    code = readFileSync(t[0], "utf8");
    const map = JSON.parse(readFileSync(t[1], "utf8")) as { mappings: string };
    segsByLine = decodeMappings(map.mappings);
  } else if (src.endsWith(".js")) {
    code = readFileSync(join(root, src), "utf8");
    segsByLine = code.split("\n").map((_, i): Segment[] => [[0, i]]);
  } else {
    skipped.push(
      `${specifier} (no transpiled copy: run it with the no-snapshot build)`,
    );
    continue;
  }
  const lineStart = [0];
  for (let i = 0; i < code.length; i++)
    if (code[i] === "\n") lineStart.push(i + 1);
  const scripts = runs.get(specifier) ?? [];
  if (!scripts.length) unloaded++;

  const lineCount = new Map<number, number>(); // original line (0-based) -> count
  const fnHits = new Map<string, [line: number, count: number]>(); // "name@line" -> [line, count]
  for (const script of scripts.length ? scripts : [null]) {
    const counts = script ? countsFor(code.length, script.functions) : null;
    const perScript = new Map<number, number>();
    segsByLine.forEach((segs, gl) => {
      const lineEnd = lineStart[gl + 1] ?? code.length;
      segs.forEach(([col, ol], i) => {
        const start = lineStart[gl]! + col;
        const next = segs[i + 1];
        const end = Math.min(
          next ? lineStart[gl]! + next[0] : lineEnd,
          lineEnd,
        );
        // The most any of the segment's code ran; whitespace belongs to no code.
        let count = -1;
        for (let p = start; p < end; p++) {
          if (code.charCodeAt(p) <= 32) continue;
          const c = counts ? counts[p]! : 0;
          if (c > count) count = c;
        }
        if (count < 0) return; // only whitespace, or outside every range
        perScript.set(ol, Math.max(perScript.get(ol) ?? count, count));
      });
    });
    for (const [l, c] of perScript)
      lineCount.set(l, (lineCount.get(l) ?? 0) + c);
    for (const f of script?.functions ?? []) {
      if (!f.functionName) continue;
      const off = f.ranges[0].startOffset;
      const gl = lineStart.findLastIndex((s) => s <= off);
      const col = off - lineStart[gl]!;
      const segs = segsByLine[gl] ?? [];
      const seg = segs.findLast(([c]) => c <= col) ?? segs[0];
      if (!seg) continue;
      // lcov identifies a function by its name alone, and names repeat
      // (constructor, get, ...), so the name carries the line.
      const line = seg[1] + 1;
      const name = `${f.functionName}@${line}`;
      const hits = fnHits.get(name) ?? [line, 0];
      hits[1] += f.ranges[0].count;
      fnHits.set(name, hits);
    }
  }
  lcov.push("TN:", `SF:${src}`);
  for (const [name, [line]] of fnHits) lcov.push(`FN:${line},${name}`);
  for (const [name, [, c]] of fnHits) lcov.push(`FNDA:${c},${name}`);
  lcov.push(
    `FNF:${fnHits.size}`,
    `FNH:${[...fnHits.values()].filter(([, c]) => c > 0).length}`,
  );
  const lines = [...lineCount].sort((a, b) => a[0] - b[0]);
  for (const [l, c] of lines) lcov.push(`DA:${l + 1},${c}`);
  const hit = lines.filter(([, c]) => c > 0).length;
  lcov.push(`LF:${lines.length}`, `LH:${hit}`, "end_of_record");
  totalLines += lines.length;
  hitLines += hit;
}
writeFileSync(outPath, lcov.join("\n") + "\n");
const files = lcov.filter((l) => l.startsWith("SF:")).length;
console.log(
  `wrote ${outPath}: ${files} files (${unloaded} never loaded), ${hitLines}/${totalLines} lines`,
);
if (unreadable) console.log(`${unreadable} unreadable coverage files ignored`);
if (skipped.length) console.log(`skipped:\n  ${skipped.join("\n  ")}`);
