const p = Deno.args[0];
try {
  Deno.writeTextFileSync(p, "hello");
  console.log("OK wrote", JSON.stringify(p));
} catch (e) {
  console.log("ERROR", e.name + ": " + e.message);
  Deno.exit(3);
}
