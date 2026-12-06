/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */

// `de-runtime types` declares what the runtime has: every `Deno` member and global it declares exists, and every
// public `Deno` member is declared.
const { success, stdout } = await new Deno.Command(Deno.execPath(), {
  args: ["types"],
}).output();
if (!success) throw new Error("de-runtime types failed");
const dts = new TextDecoder().decode(stdout);

const names = (text, pattern) =>
  [...text.matchAll(pattern)].map((m) => m[1]).sort();

// the members of `declare namespace Deno { ... }` (two-space indent)
const denoBlock = dts.slice(dts.indexOf("declare namespace Deno {"));
const declaredDeno = new Set(
  names(
    denoBlock,
    /^ {2}(?:function|const|let|class|namespace) ([A-Za-z_$][\w$]*)/gm,
  ),
);
const declaredGlobals = new Set(
  names(
    dts.slice(0, dts.indexOf("declare namespace Deno {")),
    /^declare (?:function|const|var|class) ([A-Za-z_$][\w$]*)/gm,
  ),
);

const problems = [];
for (const name of declaredGlobals) {
  if (!(name in globalThis))
    problems.push(`global ${name} is declared but missing`);
}
for (const name of declaredDeno) {
  // the types of the namespace that are not values (`FileInfo`, `Conn` ...) are interfaces or aliases: not matched
  if (!(name in Deno)) problems.push(`Deno.${name} is declared but missing`);
}
// `Deno.internal` and the symbol-keyed members are not public
for (const name of Object.keys(Deno)) {
  if (name !== "internal" && !declaredDeno.has(name)) {
    problems.push(`Deno.${name} is not declared`);
  }
}
if (declaredDeno.size < 80 || declaredGlobals.size < 80) {
  problems.push(
    `too few declarations: ${declaredDeno.size} Deno, ${declaredGlobals.size} global`,
  );
}
if (problems.length) {
  console.log(problems.join("\n"));
  Deno.exit(1);
}
console.log(
  `types match: ${declaredDeno.size} Deno members, ${declaredGlobals.size} globals`,
);
