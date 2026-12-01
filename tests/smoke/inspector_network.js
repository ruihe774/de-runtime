// Exercise the Network domain over the CLI inspector socket, without a
// Node API or testing features in the target. Only the fixture host is allowed.
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  (req) => {
    if (req.headers.get("upgrade") === "websocket") {
      const { socket, response } = Deno.upgradeWebSocket(req);
      socket.onmessage = (event) => socket.send(event.data);
      return response;
    }
    return new Response("recorded body", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
);
const host = `127.0.0.1:${server.addr.port}`;
const url = `http://${host}`;
const child = new Deno.Command(Deno.execPath(), {
  args: [
    "run",
    `--allow-net=${host}`,
    "--inspect-wait=127.0.0.1:0",
    "data:text/javascript,setInterval(() => {}, 1000); console.log('ready');",
  ],
  stdout: "piped",
  stderr: "piped",
}).spawn();
const stdout = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
const stderr = child.stderr.pipeThrough(new TextDecoderStream()).getReader();
let ws;
const timeout = setTimeout(() => {
  child.kill();
  console.error("Timed out waiting for inspector Network smoke test");
  Deno.exit(1);
}, 15000);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  let output = "";
  let match;
  while (!(match = output.match(/Debugger listening on (ws:\/\/\S+)/))) {
    const { value, done } = await stderr.read();
    assert(!done, `Inspector did not start: ${output}`);
    output += value;
  }
  ws = new WebSocket(match[1]);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const replies = new Map();
  const events = [];
  let wake;
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id !== undefined) replies.get(msg.id)(msg);
    else {
      events.push(msg);
      wake?.();
    }
  };
  let nextId = 0;
  async function send(method, params = {}, sessionId) {
    const id = ++nextId;
    const reply = new Promise((resolve) => replies.set(id, resolve));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    const msg = await reply;
    replies.delete(id);
    assert(!msg.error, `${method}: ${JSON.stringify(msg.error)}`);
    return msg.result;
  }
  async function event(method, filter = () => true) {
    for (;;) {
      const i = events.findIndex((e) => e.method === method && filter(e));
      if (i >= 0) return events.splice(i, 1)[0];
      await new Promise((resolve) => wake = resolve);
    }
  }
  async function evaluate(expression, sessionId) {
    const reply = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  }
  const fetchText = (path) =>
    `fetch(${JSON.stringify(url + path)}).then(r => r.text())`;
  const waitForBody = async (path, sessionId) => {
    const { params: { requestId, initiator } } = await event(
      "Network.requestWillBeSent",
      (e) => e.sessionId === sessionId && e.params.request.url === url + path,
    );
    assert(initiator, "Missing request initiator");
    await event(
      "Network.responseReceived",
      (e) => e.sessionId === sessionId && e.params.requestId === requestId,
    );
    await event(
      "Network.loadingFinished",
      (e) => e.sessionId === sessionId && e.params.requestId === requestId,
    );
    const body = await send(
      "Network.getResponseBody",
      { requestId },
      sessionId,
    );
    assert(
      body.body === "recorded body" && !body.base64Encoded,
      JSON.stringify(body),
    );
  };
  const assertQuiet = () =>
    assert(
      !events.some((e) => e.method.startsWith("Network.")),
      "Unexpected Network event",
    );

  await send("Runtime.runIfWaitingForDebugger");
  assert((await stdout.read()).value.includes("ready"), "Target did not start");
  assert(
    await evaluate(fetchText("/before")) === "recorded body",
    "Fetch failed before enable",
  );
  assertQuiet();
  const privateOps = await evaluate(
    `Object.keys(Deno[Deno.internal].core.ops).filter(n => n.startsWith("op_inspector"))`,
  );
  assert(privateOps.length === 0, "Inspector ops exposed to target scripts");

  await send("Network.enable");
  // The synchronous start of fetch() runs while Runtime.evaluate is being dispatched.
  assert(
    await evaluate(fetchText("/main")) === "recorded body",
    "Main fetch failed",
  );
  await waitForBody("/main");
  const denied = await evaluate(
    `fetch("http://127.0.0.2:${server.addr.port}").then(() => "allowed", e => e.name)`,
  );
  assert(denied === "NotCapable", `Unexpected denied fetch result: ${denied}`);
  assertQuiet();

  const wsUrl = `ws://${host}/socket`;
  assert(
    await evaluate(`new Promise((resolve, reject) => {
    const ws = new WebSocket(${JSON.stringify(wsUrl)});
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ws.send(new Uint8Array([1, 2, 3]));
    ws.onmessage = (e) => { ws.close(); resolve(new Uint8Array(e.data).join(",")); };
    ws.onerror = reject;
  })`) === "1,2,3",
    "WebSocket echo failed",
  );
  const { params: { requestId } } = await event(
    "Network.webSocketCreated",
    (e) => e.params.url === wsUrl,
  );
  const onClient = (e) => e.params.requestId === requestId;
  const handshake = await event(
    "Network.webSocketHandshakeResponseReceived",
    onClient,
  );
  assert(
    handshake.params.response.status === 101,
    "Incorrect WebSocket handshake status",
  );
  const frame = await event("Network.webSocketFrameReceived", onClient);
  assert(
    frame.params.response.opcode === 2 &&
      frame.params.response.payloadData === "AQID",
    "Incorrect binary frame encoding",
  );
  await event("Network.webSocketClosed", onClient);
  events.length = 0;

  await send("Network.disable");
  assert(
    await evaluate(fetchText("/after")) === "recorded body",
    "Fetch failed after disable",
  );
  assertQuiet();

  await send("Target.setAutoAttach", {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  });
  const workerSource = `await ${
    fetchText("/worker")
  }; setInterval(() => {}, 1000);`;
  const workerUrl = `data:text/javascript,${encodeURIComponent(workerSource)}`;
  await evaluate(
    `globalThis.worker = new Worker(${
      JSON.stringify(workerUrl)
    }, { type: "module" }); undefined`,
  );
  const { params: { sessionId } } = await event("Target.attachedToTarget");
  await send("Network.enable", {}, sessionId);
  await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
  await waitForBody("/worker", sessionId);
  await evaluate("worker.terminate()");
  assertQuiet();
  console.log("Network profiling passed");
} finally {
  clearTimeout(timeout);
  ws?.close();
  child.kill();
  await child.status;
  await server.shutdown();
}
