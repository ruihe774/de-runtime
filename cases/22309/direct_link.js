try { console.log("read via link path: OK", Deno.readTextFileSync("/tmp/de-runtime-repro-20261203-c09b8580/cases/22309/link/file.txt").trim()); }
catch (e) { console.log("read via link path: ERROR", e.constructor.name, e.message); }
