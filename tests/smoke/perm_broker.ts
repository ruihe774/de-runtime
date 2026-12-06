/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The permission broker protocol around signals: `Deno.kill()` sends the `run`
// request with a null value plus a `kill` object, a spawn does not, and the
// broker's answer is final. The broker here denies signals to non-children.
import { assert, assertEquals } from "./assert.ts";

interface Request {
  v: number;
  id: number;
  permission: string;
  value: string | null;
  kill?: { targetPid: number; signal: string; child: boolean };
}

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
      const deny = request.kill !== undefined && !request.kill.child;
      const response = deny
        ? { id: request.id, result: "deny", reason: "signals only to children" }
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
  args: [
    "run",
    "--no-prompt",
    new URL("./perm_broker_child.js", import.meta.url).pathname,
  ],
  env: { DENO_PERMISSION_BROKER_PATH: socket },
  stdout: "piped",
  stderr: "inherit",
}).output();
listener.close();
await Deno.remove(dir, { recursive: true });
assertEquals(output.code, 0);
const result = JSON.parse(new TextDecoder().decode(output.stdout));

assertEquals(result.signals, [
  "ok",
  "NotCapable",
  "NotCapable",
  "ok",
  "TypeError",
  "NotCapable",
  "NotCapable",
]);
const run = requests.filter((r) => r.permission === "run");
assert(run.every((r) => r.v === 1 && r.value === null));
assertEquals(
  run.map((r) => r.kill),
  [
    undefined, // spawn: the allow-all probe the broker answered
    { targetPid: result.first, signal: "SIGTERM", child: true },
    { targetPid: result.first, signal: "SIGTERM", child: false },
    { targetPid: 2147483647, signal: "SIGABRT", child: false },
    undefined,
    { targetPid: result.second, signal: "0", child: true },
    { targetPid: result.second, signal: "SIGFOO", child: true },
    { targetPid: 0, signal: "0", child: false },
    { targetPid: -1, signal: "0", child: false },
  ],
);
console.log("ok");
