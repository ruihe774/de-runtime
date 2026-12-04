/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// --inspect-brk: a debugger finds the script on /json, connects over the
// Chrome DevTools Protocol, is paused at the start of the (TypeScript) script,
// steps and evaluates in it, and resumes it; the finished program then waits
// for the debugger to disconnect.
const dir = Deno.makeTempDirSync();
const script = `${dir}/target.ts`;
Deno.writeTextFileSync(
  script,
  "const answer: number = 42;\nconsole.log(`resumed ${answer}`);\n",
);
const child = new Deno.Command(Deno.execPath(), {
  args: ["run", "--inspect-brk=127.0.0.1:0", script],
  stdout: "piped",
  stderr: "piped",
}).spawn();
const stdout = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
const stderr = child.stderr.pipeThrough(new TextDecoderStream()).getReader();
let err = "";
async function stderrUntil(text) {
  while (!err.includes(text)) {
    const { value, done } = await stderr.read();
    if (done) throw new Error(`"${text}" not in stderr: ${err}`);
    err += value;
  }
}

await stderrUntil("waiting for debugger to connect");
const wsUrl = err.match(/Debugger listening on (ws:\/\/\S+)/)[1];
const targets = await (
  await fetch(`http://${new URL(wsUrl).host}/json`)
).json();
console.log(
  "listed:",
  targets.some(
    (t) => t.webSocketDebuggerUrl === wsUrl && t.url.endsWith("target.ts"),
  ),
);

const ws = new WebSocket(wsUrl);
await new Promise((resolve) => (ws.onopen = resolve));
const replies = new Map();
const events = [];
let wake = null;
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id !== undefined) replies.get(msg.id)(msg);
  else {
    events.push(msg);
    wake?.();
  }
};
let nextId = 1;
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => replies.set(id, resolve));
}
async function event(method, filter = () => true) {
  for (;;) {
    const i = events.findIndex((e) => e.method === method && filter(e));
    if (i >= 0) return events.splice(i, 1)[0];
    await new Promise((resolve) => (wake = resolve));
  }
}

await send("Runtime.enable");
await send("Debugger.enable");
const parsed = await event("Debugger.scriptParsed", (e) =>
  e.params.url.endsWith("target.ts"),
);
send("Runtime.runIfWaitingForDebugger");
const paused = await event("Debugger.paused");
const top = paused.params.callFrames[0];
console.log(
  "paused in script:",
  top.location.scriptId === parsed.params.scriptId,
);
// Past the first statement, `answer` is set.
await send("Debugger.stepOver");
const stepped = await event("Debugger.paused");
const evaluated = await send("Debugger.evaluateOnCallFrame", {
  callFrameId: stepped.params.callFrames[0].callFrameId,
  expression: "answer + 1",
});
console.log("evaluated:", evaluated.result.result.value);
await send("Debugger.resume");

let out = "";
while (!out.includes("\n")) {
  const { value, done } = await stdout.read();
  if (done) break;
  out += value;
}
console.log("child:", out.trim());
await stderrUntil("Waiting for the debugger to disconnect...");
ws.close();
console.log("exit code:", (await child.status).code);
Deno.removeSync(dir, { recursive: true });
