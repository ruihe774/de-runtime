Deno.chdir("/tmp/de-runtime-repro-20261203-c09b8580/cases/22309/link");
console.log("cwd:", Deno.cwd());
try { console.log("read: OK", Deno.readTextFileSync(Deno.cwd() + "/file.txt").trim()); }
catch (e) { console.log("read: ERROR", e.constructor.name, e.message); }
