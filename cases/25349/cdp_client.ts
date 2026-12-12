// Minimal Chrome DevTools Protocol client (run with the system `deno`) used to
// read the compiled user script and V8 CPU profile from de-runtime's inspector.
// Usage: deno run -A cdp_client.ts <port> <source.ts> <outdir>
const [portArg, sourcePath, outDir] = Deno.args;
const port = Number(portArg);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let targets: any[] = [];
for (let i = 0; i < 100; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    targets = await res.json();
    if (targets.length > 0) break;
  } catch (_) { /* not listening yet */ }
  await sleep(100);
}
if (targets.length === 0) {
  console.error("no inspector target");
  Deno.exit(2);
}
console.log("target:", targets[0].webSocketDebuggerUrl);
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = (e) => reject(new Error("ws error: " + e));
});

let nextId = 1;
const pending = new Map<number, (v: any) => void>();
const scripts: any[] = [];
let pausedResolve: (() => void) | null = null;

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data as string);
  if (msg.id !== undefined) {
    const resolve = pending.get(msg.id);
    if (resolve) { pending.delete(msg.id); resolve(msg); }
    return;
  }
  if (msg.method === "Debugger.scriptParsed") scripts.push(msg.params);
  if (msg.method === "Debugger.paused") pausedResolve?.();
};
function send(method: string, params: any = {}): Promise<any> {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => pending.set(id, resolve));
}

await send("Debugger.enable");
await send("Runtime.enable");

// The main module was compiled before the runtime blocked waiting for us.
const base = sourcePath.split("/").pop()!;
let script = scripts.find((s) => s.url.endsWith("/" + base));
if (!script) {
  // Give V8 a moment to report scripts that were parsed before enable.
  for (let i = 0; i < 50 && !script; i++) {
    await sleep(100);
    script = scripts.find((s) => s.url.endsWith("/" + base));
  }
}
if (!script) {
  console.error("script not found; parsed:", scripts.map((s) => s.url));
  Deno.exit(3);
}
const source = (await send("Debugger.getScriptSource", { scriptId: script.scriptId }))
  .result.scriptSource as string;
await Deno.writeTextFile(`${outDir}/emitted.js`, source);
const emittedLines = source.split("\n");
console.log("script:", script.url, "emittedLines:", emittedLines.length);

// Unblock --inspect-brk, then get paused at the first statement.
const paused = new Promise<void>((resolve) => { pausedResolve = resolve; });
await send("Runtime.runIfWaitingForDebugger");
await Promise.race([paused, sleep(3000)]);
await send("Profiler.enable");
await send("Profiler.setSamplingInterval", { interval: 500 });
await send("Profiler.start");
await send("Debugger.resume");
// Let both busy functions run and the module finish.
await sleep(2500);
const profile = (await send("Profiler.stop")).result.profile;
await Deno.writeTextFile(`${outDir}/profile.json`, JSON.stringify(profile));

for (const name of ["pruneA", "pruneB"]) {
  const srcLine = sourcePath && (await Deno.readTextFile(sourcePath))
    .split("\n").findIndex((l) => l.startsWith(`function ${name}(`)) + 1;
  const emittedLine = emittedLines.findIndex((l) => l.startsWith(`function ${name}(`)) + 1;
  const nodes = (profile.nodes as any[]).filter((n) =>
    n.callFrame.functionName === name && n.callFrame.url.endsWith("/" + base)
  );
  const lines = [...new Set(nodes.map((n) => n.callFrame.lineNumber + 1))];
  console.log(
    `${name}: sourceLine=${srcLine} emittedLine=${emittedLine} profileLineNumbers=${JSON.stringify(lines)}`,
  );
}
ws.close();
Deno.exit(0);
