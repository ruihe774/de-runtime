try {
  Deno.chdir("link");
  console.log("chdir: OK");
} catch (e) {
  console.log("chdir: ERROR", e.constructor.name, e.code, e.message);
}
console.log("cwd:", Deno.cwd());
try {
  const text = Deno.readTextFileSync(Deno.cwd() + "/file.txt");
  console.log("read via cwd: OK", JSON.stringify(text.trim()));
} catch (e) {
  console.log("read via cwd: ERROR", e.constructor.name, e.code, e.message);
}
