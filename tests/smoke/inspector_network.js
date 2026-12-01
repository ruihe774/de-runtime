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
    const path = new URL(req.url).pathname;
    if (path.startsWith("/cancel") || path.startsWith("/abort")) {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("first chunk"));
          },
        }),
      );
    }
    if (path === "/error") {
      return new Response("invalid gzip", {
        headers: { "content-encoding": "gzip" },
      });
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

  const waitForFailure = async (path) => {
    const { params: { requestId } } = await event(
      "Network.requestWillBeSent",
      (e) => e.params.request.url === url + path,
    );
    await event(
      "Network.responseReceived",
      (e) => e.params.requestId === requestId,
    );
    await event(
      "Network.loadingFailed",
      (e) => e.params.requestId === requestId,
    );
    assert(
      !events.some((e) =>
        e.params.requestId === requestId &&
        (e.method === "Network.loadingFinished" ||
          e.method === "Network.loadingFailed")
      ),
      `Duplicate terminal event for ${path}`,
    );
  };
  for (const path of ["/cancel", "/cancel-pending"]) {
    assert(
      await evaluate(`(async () => {
        const ac = new AbortController();
        let timer;
        try {
          const response = await fetch(${
        JSON.stringify(url + path)
      }, { signal: ac.signal });
          let cancel;
          if (${JSON.stringify(path)} === "/cancel-pending") {
            const reader = response.body.getReader();
            await reader.read();
            const pending = reader.read();
            cancel = reader.cancel().then(async () => (await pending).done);
          } else {
            cancel = response.body.cancel().then(() => true);
          }
          return await Promise.race([
            cancel,
            new Promise(resolve => timer = setTimeout(() => resolve(false), 1000)),
          ]);
        } finally {
          clearTimeout(timer);
          ac.abort();
        }
      })()`),
      `Response cancellation stalled for ${path}`,
    );
    await waitForFailure(path);
  }
  for (const path of ["/abort", "/abort-pending", "/abort-reason"]) {
    assert(
      await evaluate(`(async () => {
        const ac = new AbortController();
        const response = await fetch(${
        JSON.stringify(url + path)
      }, { signal: ac.signal });
        const reader = response.body.getReader();
        const reason = ${JSON.stringify(path)} === "/abort-reason"
          ? { toString() { throw new Error("must not escape instrumentation"); } }
          : new Error("abort sentinel");
        const closed = reader.closed.then(() => false, e => e === reason);
        let pending;
        if (${JSON.stringify(path)} === "/abort-pending") {
          await reader.read();
          pending = reader.read().then(() => false, e => e === reason);
        }
        ac.abort(reason);
        return await closed && (pending === undefined || await pending);
      })()`),
      `Abort did not preserve the original reason for ${path}`,
    );
    await waitForFailure(path);
  }
  assert(
    await evaluate(`(async () => {
      const response = await fetch(${JSON.stringify(url + "/unaligned")});
      const reader = response.body.getReader({ mode: "byob" });
      try {
        while (!(await reader.read(new Uint16Array(1))).done) {}
        return false;
      } catch (e) {
        return e instanceof TypeError;
      }
    })()`),
    "An unaligned BYOB read did not fail",
  );
  await waitForFailure("/unaligned");
  assert(
    await evaluate(`${fetchText("/error")}.then(() => false, () => true)`),
    "Invalid compressed response did not fail",
  );
  await waitForFailure("/error");

  await evaluate(
    `fetch(${
      JSON.stringify(url + "/unread")
    }).then(response => { globalThis.unreadResponse = response; })`,
  );
  const { params: { requestId: unreadId } } = await event(
    "Network.requestWillBeSent",
    (e) => e.params.request.url === url + "/unread",
  );
  await event(
    "Network.responseReceived",
    (e) => e.params.requestId === unreadId,
  );
  const buffered = await send("Network.streamResourceContent", {
    requestId: unreadId,
  });
  assert(buffered.bufferedData === "", "Inspector read an unconsumed response");
  assert(
    !events.some((e) =>
      e.params.requestId === unreadId &&
      (e.method === "Network.dataReceived" ||
        e.method === "Network.loadingFinished")
    ),
    "Inspector drained an unconsumed response",
  );
  assert(
    await evaluate(`(async () => {
      const reader = unreadResponse.body.getReader({ mode: "byob" });
      let text = "";
      for (;;) {
        const { value, done } = await reader.read(new Uint8Array(3));
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      delete globalThis.unreadResponse;
      return text;
    })()`) === "recorded body",
    "BYOB response consumption failed",
  );
  await event(
    "Network.loadingFinished",
    (e) => e.params.requestId === unreadId,
  );
  let captured = "";
  for (let i = 0; i < events.length;) {
    if (
      events[i].method === "Network.dataReceived" &&
      events[i].params.requestId === unreadId
    ) {
      captured += atob(events.splice(i, 1)[0].params.data);
    } else {
      i++;
    }
  }
  assert(captured === "recorded body", "Incorrect streamed response capture");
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
  const viewTypes = [
    "Int8Array",
    "Uint8Array",
    "Uint8ClampedArray",
    "Int16Array",
    "Uint16Array",
    "Int32Array",
    "Uint32Array",
    "Float16Array",
    "Float32Array",
    "Float64Array",
    "BigInt64Array",
    "BigUint64Array",
    "DataView",
  ];
  for (const type of viewTypes) {
    const length = type === "DataView" ? "8" : `8 / ${type}.BYTES_PER_ELEMENT`;
    assert(
      await evaluate(`new Promise((resolve, reject) => {
        const ws = new WebSocket(${JSON.stringify(wsUrl)});
        ws.binaryType = "arraybuffer";
        ws.onopen = () => {
          const bytes = new Uint8Array([
            255, 255, 255, 255, 255, 255, 255, 255,
            1, 2, 3, 4, 5, 6, 7, 8,
            255, 255, 255, 255, 255, 255, 255, 255,
          ]);
          ws.send(new ${type}(bytes.buffer, 8, ${length}));
        };
        ws.onmessage = e => { ws.close(); resolve(new Uint8Array(e.data).join(",")); };
        ws.onerror = reject;
      })`) === "1,2,3,4,5,6,7,8",
      `${type} WebSocket echo failed`,
    );
    const { params: { requestId } } = await event(
      "Network.webSocketCreated",
      (e) => e.params.url === wsUrl,
    );
    const { params: { response } } = await event(
      "Network.webSocketFrameSent",
      (e) => e.params.requestId === requestId,
    );
    assert(
      response.opcode === 2 && response.payloadData === "AQIDBAUGBwg=",
      `${type}: incorrect binary frame encoding: ${JSON.stringify(response)}`,
    );
    await event(
      "Network.webSocketClosed",
      (e) => e.params.requestId === requestId,
    );
  }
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
