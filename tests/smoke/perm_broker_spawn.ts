/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The permission broker protocol around spawns: a broker that denies the
// allow-all probe is then asked for the program with its arguments, resolved
// environment and working directory (`spawn`); one that allows the probe is
// not asked again.
import { assert, assertEquals } from "./assert.ts";

interface Request {
  id: number;
  permission: string;
  value: string | null;
  kill?: unknown;
  spawn?: { args: string[]; env: Record<string, string>; cwd: string };
}

async function runUnderBroker(allowProbe: boolean, script: string) {
  const dir = await Deno.makeTempDir();
  const socket = `${dir}/broker.sock`;
  const listener = Deno.listen({ transport: "unix", path: socket });
  const requests: Request[] = [];
  async function serve(conn: Deno.Conn) {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of conn.readable) {
      pending += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const request: Request = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        requests.push(request);
        const probe = request.permission === "run" && request.value === null;
        const response =
          probe && !allowProbe
            ? { id: request.id, result: "deny", reason: "name the program" }
            : { id: request.id, result: "allow" };
        await conn.write(
          new TextEncoder().encode(JSON.stringify(response) + "\n"),
        );
      }
    }
  }
  (async () => {
    for await (const conn of listener) serve(conn).catch(() => {});
  })();
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--no-prompt", script, allowProbe ? "allow" : "deny"],
    env: { DENO_PERMISSION_BROKER_PATH: socket, SPIKE_INHERITED: "yes" },
    stdout: "piped",
    stderr: "inherit",
  }).output();
  listener.close();
  await Deno.remove(dir, { recursive: true });
  assertEquals(output.code, 0);
  return requests.filter((r) => r.permission === "run");
}

const script = new URL("./perm_broker_spawn_child.js", import.meta.url)
  .pathname;

const asked = await runUnderBroker(false, script);
const spawns = asked.filter((r) => r.value !== null);
// Five spawns, each asked for with the allow-all probe first; the sixth
// attempt (LD_PRELOAD) is refused after its probe, without naming the program.
assertEquals(asked.filter((r) => r.value === null).length, 6);
assertEquals(spawns.length, 5);
assert(spawns.every((r) => r.spawn !== undefined && r.kill === undefined));
assert(spawns.every((r) => r.value === "/bin/echo"));
const [inherit, cleared, deno, sync, run] = spawns.map((r) => r.spawn!);
assertEquals(inherit.args, ["a b", "--flag", ""]);
// Inherited from the launcher, set by the script, and given to the command.
assertEquals(inherit.env.SPIKE_INHERITED, "yes");
assertEquals(inherit.env.SPIKE_SET, "set at runtime");
assertEquals(inherit.env.SPIKE_EXTRA, "extra");
assertEquals(inherit.cwd, "/");
assertEquals(cleared.args, []);
assertEquals(cleared.env, { ONLY: "1" });
assertEquals(deno.cwd, Deno.cwd());
// Deno.Command's outputSync and Deno.run ask the same question.
assertEquals(sync.args, ["sync", "x y"]);
assertEquals(sync.cwd, "/");
assertEquals(sync.env.SPIKE_SYNC, "1");
assertEquals(sync.env.SPIKE_SET, "set at runtime");
assertEquals(run.args, ["run", "x y"]);
assertEquals(run.cwd, "/");
assertEquals(run.env.SPIKE_RUN, "1");
assertEquals(run.env.SPIKE_SET, "set at runtime");

// The allow-all probe answered with allow: the program is never named.
const allowed = await runUnderBroker(true, script);
assertEquals(
  allowed.filter((r) => r.value !== null),
  [],
);
assert(allowed.every((r) => r.spawn === undefined));
// One probe per spawn (the child skips the LD_PRELOAD attempt here).
assertEquals(allowed.length, 5);
console.log("ok");
