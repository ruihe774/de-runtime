// deno-lint-ignore-file no-console
// A failed dynamic import is remembered: the file exists the second time.
const target = Deno.makeTempDirSync() + "/target.js";
const url = "file://" + target;
for (let i = 0; i < 2; i++) {
  try {
    await import(url);
    console.log("imported");
  } catch {
    console.log("fail");
  }
  Deno.writeTextFileSync(target, "");
}
