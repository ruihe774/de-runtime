const path = Deno.args[0];
const mode = Deno.args[1] || "read";
try {
  const f = await Deno.open(path, mode === "write" ? { write: true } : { read: true });
  console.log("OPEN OK: " + path);
  f.close();
} catch (e) {
  console.log("OPEN FAIL: " + path + " -> " + e.name + ": " + e.message.split("\n")[0]);
}
