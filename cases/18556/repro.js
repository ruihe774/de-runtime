// Issue 18556: Deno.Command().spawn() with an env value of undefined.
// The issue's claim: the rejection error is opaque (serde_v8 "ExpectedString")
// and never names the offending env entry.
const variants = [
  ["undefined env value", { HELLO: undefined }],
  ["string env value (control)", { HELLO: "world" }],
  ["empty env object (control)", {}],
];

for (const [label, env] of variants) {
  try {
    const command = new Deno.Command("/bin/true", {
      args: [],
      env,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    });
    const child = command.spawn();
    console.log(`${label}: spawn OK pid=${child.pid}`);
    child.kill();
  } catch (e) {
    console.log(`${label}: ERROR ${e?.constructor?.name}: ${e?.message}`);
    if (e?.stack) console.log("  stack-top:", String(e.stack).split("\n")[1]?.trim());
  }
}
