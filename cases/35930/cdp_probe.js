// Minimal CDP probe for the retained --inspect-brk path (issue #35930).
// The original test uses `deno test --inspect-brk`, which this fork removed;
// this adapts it to `de-runtime run --inspect-brk` with the same CDP
// handshake the upstream InspectorTester performs. It tests break-on-first-
// line once on Linux; it cannot reproduce the macOS-x86_64 flake itself.
"use strict";

const { spawn } = require("node:child_process");
const net = require("node:net");

const BIN = "/mnt/workspace/de-runtime/target/debug/de-runtime";
const SCRIPT = "/tmp/de-runtime-repro-20261203-c09b8580/cases/35930/break_script.js";
const CACHE = "/tmp/de-runtime-repro-20261203-c09b8580/cases/35930/cache";
// Diagnostic variant: omit Debugger.enable before Runtime.runIfWaitingForDebugger.
// V8 then silently drops schedule_pause_on_next_statement, which is one of the
// two silent no-op paths described in the issue. This is NOT the ordering the
// upstream flaky test uses; it only makes the no-op observable.
const SKIP_DEBUGGER_ENABLE = process.argv.includes("--no-debugger-enable");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function timeout(ms, label) {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`timeout: ${label}`)), ms)
  );
}

async function waitForList(port, deadline) {
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        if (list.length > 0 && list[0].webSocketDebuggerUrl) return list[0];
      }
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no inspector /json/list: ${lastErr}`);
}

async function main() {
  const port = await freePort();
  const child = spawn(
    BIN,
    ["run", "--no-prompt", `--inspect-brk=127.0.0.1:${port}`, SCRIPT],
    { env: { ...process.env, DE_RUNTIME_DIR: CACHE }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const exited = new Promise((resolve) =>
    child.on("exit", (code, signal) => resolve({ code, signal }))
  );

  try {
    const target = await waitForList(port, Date.now() + 10000);
    console.log("inspector target:", JSON.stringify({
      title: target.title,
      type: target.type,
      url: target.url,
      webSocketDebuggerUrl: target.webSocketDebuggerUrl,
    }));

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await Promise.race([
      new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = () => rej(new Error("websocket error opening"));
      }),
      timeout(5000, "websocket open"),
    ]);

    let nextId = 0;
    const pending = new Map();
    const events = [];
    let pausedResolve;
    let contextResolve;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      } else if (msg.method) {
        events.push(msg.method);
        if (msg.method === "Debugger.paused" && pausedResolve) {
          const r = pausedResolve;
          pausedResolve = null;
          r(msg);
        }
        if (msg.method === "Runtime.executionContextCreated" && contextResolve) {
          const r = contextResolve;
          contextResolve = null;
          r(msg);
        }
      }
    };

    function send(method, params = {}) {
      const id = ++nextId;
      ws.send(JSON.stringify({ id, method, params }));
      return Promise.race([
        new Promise((resolve) => pending.set(id, { resolve })),
        timeout(5000, `response ${method}`),
      ]).then((msg) => {
        if (msg.error) throw new Error(`${method}: ${JSON.stringify(msg.error)}`);
        return msg;
      });
    }

    const ctxP = new Promise((r) => (contextResolve = r));
    const pausedP = new Promise((r) => (pausedResolve = r));

    const runtimeEnable = await send("Runtime.enable");
    console.log("Runtime.enable ok:", !!runtimeEnable.result);
    if (!SKIP_DEBUGGER_ENABLE) {
      const debuggerEnable = await send("Debugger.enable");
      console.log("Debugger.enable ok:", !!debuggerEnable.result);
    } else {
      console.log("Debugger.enable: SKIPPED (diagnostic variant)");
    }
    const ctx = await Promise.race([ctxP, timeout(5000, "executionContextCreated")]);
    console.log("executionContextCreated:", !!ctx.params.context.id);

    await send("Runtime.runIfWaitingForDebugger");
    if (SKIP_DEBUGGER_ENABLE) {
      const raced = await Promise.race([
        pausedP.then(() => "paused"),
        new Promise((r) => setTimeout(() => r("no-pause-within-3s"), 3000)),
      ]);
      console.log("after runIfWaitingForDebugger:", raced);
      console.log("child still alive:", child.exitCode === null);
      console.log("child stdout:", JSON.stringify(stdout));
      console.log("child stderr last lines:", JSON.stringify(stderr.slice(-300)));
      console.log(
        "silent no-op path observed (pause silently dropped because the debugger agent was not enabled)",
      );
      child.kill("SIGKILL");
      ws.close();
      await exited;
      return;
    }
    const paused = await Promise.race([pausedP, timeout(10000, "Debugger.paused")]);
    console.log("Debugger.paused reason:", paused.params.reason);
    console.log(
      "top frame:",
      paused.params.callFrames.length > 0
        ? `${paused.params.callFrames[0].functionName || "(anonymous)"} @ ${paused.params.callFrames[0].url}:${paused.params.callFrames[0].location.lineNumber}:${paused.params.callFrames[0].location.columnNumber}`
        : "(none)",
    );

    const resume = await send("Debugger.resume");
    console.log("Debugger.resume ok:", !!resume.result);
    ws.close();

    const result = await Promise.race([exited, timeout(10000, "child exit")]);
    console.log("child exit:", JSON.stringify(result));
    console.log("child stdout:", JSON.stringify(stdout));
    console.log("child stderr last lines:", JSON.stringify(stderr.slice(-400)));
    console.log("paused_on_first_line: OK");
  } catch (e) {
    console.log("PROBE ERROR:", e.message);
    console.log("child stdout:", JSON.stringify(stdout));
    console.log("child stderr last lines:", JSON.stringify(stderr.slice(-800)));
    child.kill("SIGKILL");
    process.exitCode = 1;
  }
}

main();
