#!/usr/bin/env node
// Regenerates references/ast-factory-and-guards-index.md from the installed typescript package's .d.ts files.
//   cd <dir with typescript@7.1.x in node_modules> && node <skill>/scripts/gen-factory-index.mjs > <skill>/references/ast-factory-and-guards-index.md
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "noop.js"));
const pkgJson = require.resolve("typescript/package.json");
const root = path.dirname(pkgJson);
const version = JSON.parse(readFileSync(pkgJson, "utf8")).version;
const read = (p) => readFileSync(path.join(root, p), "utf8");
const fns = (src) =>
  [...src.matchAll(/^export declare function (\w+)(.*)$/gm)].map((m) => ({
    name: m[1],
    sig: m[1] + m[2].replace(/;$/, ""),
  }));

const factory = fns(read("dist/ast/factory.generated.d.ts"));
const creates = factory.filter((f) => f.name.startsWith("create"));
const updates = factory
  .filter((f) => f.name.startsWith("update"))
  .map((f) => f.name);
const others = factory.filter((f) => !/^(create|update)/.test(f.name));
const generatedGuards = [
  ...new Set(fns(read("dist/ast/is.generated.d.ts")).map((f) => f.name)),
];
const handGuards = [
  ...new Set(fns(read("dist/ast/is.d.ts")).map((f) => f.name)),
];

const out = [];
out.push(
  `# AST factory and guard index (generated from typescript@${version} \`dist/ast/*.d.ts\`)`,
  "",
);
out.push(
  "Look up exact `create*` parameter lists and the full set of `is*` guards here instead of guessing.",
);
out.push(
  "Regenerate with `scripts/gen-factory-index.mjs` when the installed version differs.",
  "",
);
out.push(
  "Contents: factory helpers · create* signatures · update* names · generated is* guards · hand-written guards",
  "",
);
out.push(
  "## Factory helpers (`typescript/ast/factory`, also `factory.*` from `typescript/ast`)",
  "",
  "```ts",
  ...others.map((f) => f.sig),
  "```",
  "",
);
out.push("## create* signatures (" + creates.length + ")", "");
out.push(
  "All parameters are positional; pass `undefined` for absent optional children. Parameters marked `?` may be omitted only at the end.",
  "",
);
out.push("```ts", ...creates.map((f) => f.sig), "```", "");
out.push("## update* names (" + updates.length + ")", "");
out.push(
  "Each takes the existing node first, then the same parameters as its `create*` twin; it returns the same node when nothing changed.",
  "",
);
out.push(updates.join(", "), "");
out.push(
  "## Generated guards (`typescript/ast` or `typescript/ast/is`) (" +
    generatedGuards.length +
    ")",
  "",
  generatedGuards.join(", "),
  "",
);
out.push(
  "## Hand-written guards and helpers in `is.d.ts` (" + handGuards.length + ")",
  "",
  handGuards.join(", "),
  "",
);
process.stdout.write(out.join("\n"));
