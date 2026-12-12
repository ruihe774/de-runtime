// Linux negative/platform control for denoland/deno#31761.
// The same multibyte component with a trailing dot is legal on Linux; the
// faulty trimming is guarded by is_windows(), so this must not panic here.
const name = "ж".repeat(16) + "a".repeat(38) + ".";
const dir = new URL("./" + name + "/", import.meta.url);
try { Deno.removeSync(dir, { recursive: true }); } catch { /* absent */ }
Deno.mkdirSync(dir, { recursive: true });
const f = new URL("f", dir);
Deno.writeTextFileSync(f, "x");
const st = Deno.statSync(f);
console.log("component UTF-8 bytes:", new TextEncoder().encode(name).length);
console.log("component UTF-16 units:", name.length);
console.log("created and statted on Linux:", st.isFile, st.size);
Deno.removeSync(dir, { recursive: true });
