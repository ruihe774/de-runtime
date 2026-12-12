// Windows-only repro for denoland/deno#24791, written from the issue's
// commands. NOT EXECUTED: this reproduction host is Linux, and the check that
// handles device paths is `cfg!(windows)` (runtime/permissions/lib.rs).
// Expected (pre-1.43 behavior): each form opens the console device and
// `isTerminal()` is true. Reported since 1.43: NotFound / "entity not found".
//
// Run on Windows with:
//   de-runtime eval --no-prompt "const f = Deno.openSync('CONOUT$', {read: true, write: true}); console.log(f.isTerminal());"
//   de-runtime eval --no-prompt "const f = Deno.openSync('//./CONOUT$', {read: true, write: true}); console.log(f.isTerminal());"
//   de-runtime eval --no-prompt "const f = Deno.openSync('\\\\\\\\.\\\\CONOUT$', {read: true, write: true}); console.log(f.isTerminal());"
//
// This file uses the run form with explicit permissions:
//   de-runtime run --no-prompt --allow-read --allow-write windows_repro.js
const forms = ["CONOUT$", "//./CONOUT$", "\\\\.\\CONOUT$"];
for (const path of forms) {
  try {
    const f = Deno.openSync(path, { read: true, write: true });
    console.log(`OK ${JSON.stringify(path)} isTerminal=${f.isTerminal()}`);
    f.close();
  } catch (e) {
    console.log(`FAIL ${JSON.stringify(path)} ${e.name}: ${e.message}`);
  }
}
