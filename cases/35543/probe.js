const path = Deno.args[0];
try {
  const text = Deno.readTextFileSync(path);
  console.log("OK len=" + text.length);
  try {
    console.log("realpath=" + Deno.realPathSync(path));
  } catch (e) {
    console.log("realpath error: " + e.message);
  }
} catch (e) {
  console.log("FAIL " + e.message);
  Deno.exit(7);
}
