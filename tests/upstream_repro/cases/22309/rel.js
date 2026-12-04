console.log("cwd:", Deno.cwd());
try { console.log("direct read: OK", Deno.readTextFileSync("./file.txt").trim()); }
catch (e) { console.log("direct read: ERROR", e.constructor.name, e.code, e.message); }
