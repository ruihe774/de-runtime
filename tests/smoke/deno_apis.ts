/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { assert, assertEquals } from "./assert.ts";

// Removed rather than stubbed: these subcommands do not exist.
assert(!("lint" in Deno));
assert(!("jupyter" in Deno));

// File system
const dir = await Deno.makeTempDir();
const file = `${dir}/a.txt`;
await Deno.writeTextFile(file, "data");
assertEquals(await Deno.readTextFile(file), "data");
assertEquals((await Deno.stat(file)).size, 4);
await Deno.mkdir(`${dir}/sub/deep`, { recursive: true });
await Deno.rename(file, `${dir}/sub/b.txt`);
const names: string[] = [];
for await (const e of Deno.readDir(`${dir}/sub`)) names.push(e.name);
assertEquals(names.sort(), ["b.txt", "deep"]);
await Deno.remove(dir, { recursive: true });

// Process / env / os
assert(Deno.args.length === 2 && Deno.args[0] === "one", "Deno.args");
Deno.env.set("DE_RUNTIME_TEST", "1");
assertEquals(Deno.env.get("DE_RUNTIME_TEST"), "1");
assert(typeof Deno.pid === "number" && typeof Deno.cwd() === "string");
const out = await new Deno.Command("echo", { args: ["spawned"] }).output();
assertEquals(new TextDecoder().decode(out.stdout).trim(), "spawned");
assert(import.meta.url.startsWith("file://") && import.meta.main !== undefined);

// Raw TCP
const listener = Deno.listen({ port: 0, hostname: "127.0.0.1" });
const accepted = listener.accept().then(async (conn) => {
  const buf = new Uint8Array(4);
  await conn.read(buf);
  await conn.write(buf);
  conn.close();
});
const conn = await Deno.connect({
  port: (listener.addr as Deno.NetAddr).port,
  hostname: "127.0.0.1",
});
await conn.write(new TextEncoder().encode("ping"));
const echoed = new Uint8Array(4);
await conn.read(echoed);
assertEquals(new TextDecoder().decode(echoed), "ping");
conn.close();
await accepted;
listener.close();

// Permissions API
assertEquals((await Deno.permissions.query({ name: "read" })).state, "granted");

// Exit code is propagated by the runner
Deno.exitCode = 3;
console.log("ok");
