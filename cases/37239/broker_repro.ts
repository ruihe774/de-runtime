// Adapted from denoland/deno#37239 (permission broker request tracing).
// Run: de-runtime run --allow-all broker_repro.ts <deny-null|allow-null> <spawn|kill|ld>
//
// Starts a Unix-socket permission broker (DENO_PERMISSION_BROKER_PATH) and
// runs a child Deno from stdin. The broker logs every `run` request it sees.
//   deny-null : deny `run` with a null value (forces the spawn probe to fall
//               back to a named request), allow everything else.
//   allow-null: allow `run` null (what a broker must do to permit Deno.kill).
// Cases: spawn (/bin/true), kill (signal an impossible pid), ld (spawn with
// LD_PRELOAD in env). The kill target is an invalid pid, so no real process is
// signalled; the op's permission check runs first.

const [policy = "deny-null", which = "spawn"] = Deno.args;

const dir = Deno.makeTempDirSync();
const sock = dir + "/b.sock";
const listener = Deno.listen({ transport: "unix", path: sock });
const seen = [];
const decoder = new TextDecoder();

let resolveDone;
const done = new Promise((r) => (resolveDone = r));

(async () => {
  for await (const conn of listener) {
    (async () => {
      let buf = "";
      try {
        for await (const chunk of conn.readable) {
          buf += decoder.decode(chunk);
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const req = JSON.parse(buf.slice(0, i));
            buf = buf.slice(i + 1);
            seen.push({ permission: req.permission, value: req.value });
            const deny = policy === "deny-null" &&
              req.permission === "run" && req.value === null;
            const reply = deny
              ? { id: req.id, result: "deny", reason: "probe denied" }
              : { id: req.id, result: "allow" };
            await conn.write(new TextEncoder().encode(JSON.stringify(reply) + "\n"));
          }
        }
      } catch (_e) {
        // connection closed
      }
      resolveDone();
    })().catch(() => {});
  }
})();

const CASES = {
  spawn: `const o = await new Deno.Command("/bin/true").output();
console.log("spawn exited", o.code);`,
  kill: `try {
  Deno.kill(2147483647, "SIGTERM");
  console.log("kill returned");
} catch (e) { console.log("kill:", e.constructor.name, "|", e.message); }`,
  ld: `const o = await new Deno.Command("/bin/true", { env: { LD_PRELOAD: "/nonexistent-broker-probe.so" } }).output();
console.log("ld spawn exited", o.code);`,
};

const childCode = CASES[which];
if (childCode === undefined) {
  console.log("unknown case", which);
  Deno.exit(2);
}

const r = await new Deno.Command(Deno.execPath(), {
  args: ["run", "--no-config", "-"],
  stdin: "piped",
  stdout: "inherit",
  stderr: "inherit",
  env: { DENO_PERMISSION_BROKER_PATH: sock },
}).spawn();
const w = r.stdin.getWriter();
await w.write(new TextEncoder().encode(childCode));
await w.close();
const status = await r.status;

// Give the broker handler a moment to observe the final request.
await new Promise((res) => setTimeout(res, 200));
const runSeen = seen.filter((s) => s.permission === "run");
console.log(
  `${policy}/${which} -> child status ${status.code}; broker run requests:`,
  JSON.stringify(runSeen),
);
try {
  listener.close();
} catch (_e) { /* already closed */ }
