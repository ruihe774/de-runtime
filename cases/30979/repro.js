// Issue 30979: reading a file under a "special" path (/dev/shm) is rejected
// unless --allow-all is granted, even when --allow-read was given.
//
// The original used node:fs/promises, which this fork does not ship; the same
// permission check is reached through Deno.readTextFile().

const path = Deno.args[0];
try {
  const text = await Deno.readTextFile(path);
  console.log(`READ OK: ${text.trim()} (${text.length} bytes)`);
} catch (e) {
  console.log(`${e.constructor.name}: ${e.message}`);
  if (e.code) console.log(`code: ${e.code}`);
}
