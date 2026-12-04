// Linux control for denoland/deno#36997 (the report is Windows-only):
// utime on a mode-0444 file. On Linux the owner may always set times, so this
// is expected to work here; it cannot exercise the Windows GENERIC_WRITE vs
// FILE_WRITE_ATTRIBUTES mechanism. Kept as a control showing the retained
// Deno.utimeSync surface.

const dir = Deno.makeTempDirSync();
const file = dir + "/ro.txt";
Deno.writeTextFileSync(file, "x");
Deno.chmodSync(file, 0o444);
console.log("mode:", (Deno.statSync(file).mode & 0o777).toString(8));

const when = new Date(Date.now() - 3_600_000);
try {
  Deno.utimeSync(file, when, when);
  console.log("utimeSync on read-only file: ok");
  console.log("mtime:", Deno.statSync(file).mtime.toISOString());
} catch (e) {
  console.log("utimeSync on read-only file:", e.constructor.name + ":", e.message);
}
