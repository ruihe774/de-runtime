/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// A symlinked script keeps its own path (made absolute and normalized, not
// canonicalized): import.meta.url, Deno.mainModule and relative imports refer
// to the link, as in upstream.
const dir = await Deno.makeTempDir();
await Deno.mkdir(`${dir}/real`);
await Deno.mkdir(`${dir}/bin`);
await Deno.writeTextFile(
  `${dir}/real/main.js`,
  `import { where } from "./dep.js";
   console.log(import.meta.url.slice(${`file://${dir}`.length}),
     Deno.mainModule === import.meta.url, where);`,
);
await Deno.writeTextFile(`${dir}/real/dep.js`, `export const where = "real";`);
await Deno.writeTextFile(`${dir}/bin/dep.js`, `export const where = "bin";`);
await Deno.symlink(`${dir}/real/main.js`, `${dir}/bin/tool.js`);
const out = await new Deno.Command(Deno.execPath(), {
  args: ["run", "tool.js"],
  cwd: `${dir}/bin`,
}).output();
const out2 = await new Deno.Command(Deno.execPath(), {
  args: ["run", `${dir}/real/../bin/./tool.js`],
}).output();
await Deno.remove(dir, { recursive: true });
const text = (o) =>
  new TextDecoder().decode(o.code === 0 ? o.stdout : o.stderr);
console.log(text(out).trim(), "|", text(out2).trim());
