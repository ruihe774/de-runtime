#!/usr/bin/env node
// Runs every `// recipe:` code block of references/recipes.md (or the markdown files given) against the typescript
// package installed in the current directory. Each block asserts its own results.
//   cd <dir with typescript@7.1.x in node_modules> && node <skill>/scripts/verify-recipes.mjs [file.md ...]
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [path.join(here, "../references/recipes.md")];
// A real project for the real-disk recipe.
const demo = mkdtempSync(path.join(os.tmpdir(), "ts7-demo-"));
mkdirSync(path.join(demo, "src"));
writeFileSync(
  path.join(demo, "tsconfig.json"),
  JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
);
writeFileSync(path.join(demo, "src/a.ts"), "export const a: number = 1;\n");
// Scratch files go in the cwd so that `typescript/*` resolves from its node_modules.
const scratch = mkdtempSync(path.join(process.cwd(), ".recipe-"));
let failed = 0,
  ran = 0;
try {
  for (const md of files) {
    const text = readFileSync(md, "utf8");
    for (const m of text.matchAll(
      /```js\n(\/\/ recipe: ([\w-]+)[\s\S]*?)```/g,
    )) {
      const [, code, name] = m;
      const file = path.join(scratch, name + ".mjs");
      writeFileSync(file, code);
      const r = spawnSync(process.execPath, [file], {
        encoding: "utf8",
        env: { ...process.env, TS7_DEMO_DIR: demo },
        timeout: 120000,
      });
      ran++;
      if (r.status === 0) console.log("ok  ", name);
      else {
        failed++;
        console.log(
          "FAIL",
          name,
          "\n" +
            (r.stdout + r.stderr)
              .split("\n")
              .map((l) => "     " + l)
              .join("\n"),
        );
      }
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
  rmSync(demo, { recursive: true, force: true });
}
console.log(`${ran - failed}/${ran} recipes passed`);
process.exit(failed || !ran ? 1 : 0);
