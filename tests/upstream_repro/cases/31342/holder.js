// Issue 31342, holder role: acquire an exclusive flock and hold it.
// Usage: holder.js <file> <holdMs>
const path = Deno.args[0];
const holdMs = Number(Deno.args[1] ?? 6000);
const file = await Deno.open(path, { read: true, append: true, create: true });
await file.lock(true);
console.log("holder: locked");
await new Promise((r) => setTimeout(r, holdMs));
await file.unlock();
file.close();
console.log("holder: released");
