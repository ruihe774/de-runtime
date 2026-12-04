/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Exercise the Network domain over the CLI inspector socket, without a
// Node API or testing features in the target. Only the fixture host is allowed.
let chunkController;
const textHeaders = { "content-type": "text/plain; charset=utf-8" };
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  async (req) => {
    if (req.headers.get("upgrade") === "websocket") {
      const { socket, response } = Deno.upgradeWebSocket(req);
      socket.onmessage = (event) => socket.send(event.data);
      return response;
    }
    const path = new URL(req.url).pathname;
    if (path.startsWith("/upload/")) {
      const bytes = [...new Uint8Array(await req.arrayBuffer())];
      return new Response(JSON.stringify(bytes), { headers: textHeaders });
    }
    if (path === "/chunks") {
      return new Response(
        new ReadableStream({
          start(controller) {
            chunkController = controller;
            controller.enqueue(new TextEncoder().encode("first "));
          },
        }),
        { headers: textHeaders },
      );
    }
    if (path === "/redirect-none") {
      return new Response("redirect body", {
        status: 302,
        headers: textHeaders,
      });
    }
    const redirects = {
      "/redirect": "/redirect-final",
      "/redirect-loop": "/redirect-loop",
      "/redirect-scheme": "data:text/plain,redirected",
      "/redirect-invalid": "http://[",
      "/redirect-denied": `http://127.0.0.2:${new URL(req.url).port}/`,
      "/redirect-bad-port": "http://127.0.0.1:1/",
      "/redirect-stream": "/redirect-final",
    };
    if (Object.hasOwn(redirects, path)) {
      await req.arrayBuffer();
      return new Response(null, {
        status: path === "/redirect-stream" ? 307 : 302,
        headers: { location: redirects[path] },
      });
    }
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
const clients = [];
const timeout = setTimeout(() => {
  child.kill();
  console.error("Timed out waiting for inspector Network smoke test");
  Deno.exit(1);
}, 30000);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function connect(inspectorUrl) {
  const ws = new WebSocket(inspectorUrl);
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
  async function request(method, params, sessionId) {
    const id = ++nextId;
    const reply = new Promise((resolve) => replies.set(id, resolve));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    const msg = await reply;
    replies.delete(id);
    return msg;
  }
  async function send(method, params = {}, sessionId) {
    const msg = await request(method, params, sessionId);
    assert(!msg.error, `${method}: ${JSON.stringify(msg.error)}`);
    return msg.result;
  }
  async function sendError(method, params, message) {
    const msg = await request(method, params);
    assert(
      msg.error?.message === message,
      `${method}: expected ${message}, got ${JSON.stringify(msg)}`,
    );
  }
  async function event(method, filter = () => true) {
    for (;;) {
      const i = events.findIndex((e) => e.method === method && filter(e));
      if (i >= 0) return events.splice(i, 1)[0];
      await new Promise((resolve) => (wake = resolve));
    }
  }
  async function evaluate(expression, sessionId) {
    const reply = await send(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  }
  function takeEvents(method, requestId, sessionId) {
    const taken = [];
    for (let i = 0; i < events.length;) {
      const e = events[i];
      if (
        e.method === method &&
        e.params.requestId === requestId &&
        e.sessionId === sessionId
      ) {
        taken.push(events.splice(i, 1)[0]);
      } else i++;
    }
    return taken;
  }
  const client = { ws, events, send, sendError, event, evaluate, takeEvents };
  clients.push(client);
  return client;
}

function assertNoTerminal(client, requestId, sessionId) {
  assert(
    !client.events.some(
      (e) =>
        e.sessionId === sessionId &&
        e.params.requestId === requestId &&
        (e.method === "Network.loadingFinished" ||
          e.method === "Network.loadingFailed"),
    ),
    `Duplicate terminal event for ${requestId}`,
  );
}

function takeProgress(client, requestId, sessionId, streaming = false) {
  const progress = client.takeEvents(
    "Network.dataReceived",
    requestId,
    sessionId,
  );
  for (const { params } of progress) {
    assert(
      streaming ? typeof params.data === "string" : params.data === undefined,
      `Unexpected progress payload: ${JSON.stringify(params)}`,
    );
    assert(
      typeof params.timestamp === "number" &&
        params.dataLength > 0 &&
        params.encodedDataLength > 0,
      `Invalid progress counts: ${JSON.stringify(params)}`,
    );
  }
  return progress;
}

async function finishBody(client, requestId, expected, sessionId) {
  await client.event(
    "Network.responseReceived",
    (e) => e.sessionId === sessionId && e.params.requestId === requestId,
  );
  await client.event(
    "Network.loadingFinished",
    (e) => e.sessionId === sessionId && e.params.requestId === requestId,
  );
  const length = new TextEncoder().encode(expected).length;
  const progress = takeProgress(client, requestId, sessionId);
  assert(
    progress.reduce((sum, e) => sum + e.params.dataLength, 0) === length,
    `Incorrect progress length for ${requestId}: ${JSON.stringify(progress)}`,
  );
  assertNoTerminal(client, requestId, sessionId);
  const body = await client.send(
    "Network.getResponseBody",
    { requestId },
    sessionId,
  );
  assert(body.body === expected && !body.base64Encoded, JSON.stringify(body));
}

try {
  let output = "";
  let match;
  while (!(match = output.match(/Debugger listening on (ws:\/\/\S+)/))) {
    const { value, done } = await stderr.read();
    assert(!done, `Inspector did not start: ${output}`);
    output += value;
  }
  const main = await connect(match[1]);
  const { events, send, event, evaluate } = main;
  const fetchText = (path) =>
    `fetch(${JSON.stringify(url + path)}).then(r => r.text())`;
  const waitForBody = async (path, sessionId) => {
    const {
      params: { requestId, initiator },
    } = await event(
      "Network.requestWillBeSent",
      (e) => e.sessionId === sessionId && e.params.request.url === url + path,
    );
    assert(initiator, "Missing request initiator");
    await finishBody(main, requestId, "recorded body", sessionId);
    return requestId;
  };
  const assertQuiet = () =>
    assert(
      !events.some((e) => e.method.startsWith("Network.")),
      "Unexpected Network event",
    );

  await send("Runtime.runIfWaitingForDebugger");
  assert((await stdout.read()).value.includes("ready"), "Target did not start");
  assert(
    (await evaluate(fetchText("/before"))) === "recorded body",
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
    (await evaluate(fetchText("/main"))) === "recorded body",
    "Main fetch failed",
  );
  await waitForBody("/main");
  assertQuiet();

  assert(
    (await evaluate(fetchText("/redirect"))) === "recorded body",
    "Redirected fetch failed",
  );
  const {
    params: { requestId: redirectId },
  } = await event(
    "Network.requestWillBeSent",
    (e) => e.params.request.url === url + "/redirect",
  );
  const { params: redirect } = await event(
    "Network.requestWillBeSent",
    (e) => e.params.request.url === url + "/redirect-final",
  );
  assert(
    redirect.requestId === redirectId &&
      redirect.redirectResponse.url === url + "/redirect" &&
      redirect.redirectResponse.status === 302,
    `Incorrect redirect chain: ${JSON.stringify(redirect)}`,
  );
  await finishBody(main, redirectId, "recorded body");
  assert(
    (await evaluate(fetchText("/redirect-none"))) === "redirect body",
    "A redirect without Location lost its body",
  );
  const {
    params: { requestId: noLocationId },
  } = await event(
    "Network.requestWillBeSent",
    (e) => e.params.request.url === url + "/redirect-none",
  );
  await finishBody(main, noLocationId, "redirect body");

  for (const path of [
    "/redirect-scheme",
    "/redirect-invalid",
    "/redirect-loop",
    "/redirect-denied",
    "/redirect-bad-port",
    "/redirect-stream",
  ]) {
    const init =
      path === "/redirect-stream"
        ? `, { method: "POST", body: new ReadableStream({ start(c) {
          c.enqueue(new TextEncoder().encode("streamed")); c.close();
        } }) }`
        : "";
    assert(
      await evaluate(`fetch(${JSON.stringify(url + path)}${init})
        .then(() => false, () => true)`),
      `Invalid redirect succeeded for ${path}`,
    );
    const {
      params: { requestId },
    } = await event(
      "Network.requestWillBeSent",
      (e) => e.params.request.url === url + path,
    );
    const { params: failure } = await event(
      "Network.loadingFailed",
      (e) => e.params.requestId === requestId,
    );
    assert(failure.errorText, `Missing redirect failure reason for ${path}`);
    assertNoTerminal(main, requestId);
    main.takeEvents("Network.requestWillBeSent", requestId);
    takeProgress(main, requestId);
  }
  assertQuiet();

  const uploadText = "héllo\u0000世界";
  const uploadCases = [
    { name: "unicode", text: uploadText },
    { name: "empty", text: "" },
    { name: "bom", text: String.fromCharCode(0xfeff) + "text" },
    { name: "unicode-bytes", text: uploadText, asBytes: true },
    { name: "binary", bytes: [255, 0, 128] },
    {
      name: "binary-utf8-header",
      bytes: [255, 0, 128],
      headers: { "content-type": "text/plain; charset=utf-8" },
    },
  ];
  for (const test of uploadCases) {
    const path = "/upload/" + test.name;
    const bytes = test.bytes ?? [...new TextEncoder().encode(test.text)];
    const body =
      test.bytes || test.asBytes
        ? `new Uint8Array(${JSON.stringify(bytes)})`
        : JSON.stringify(test.text);
    const expected = JSON.stringify(bytes);
    assert(
      (await evaluate(`fetch(${JSON.stringify(url + path)}, {
        method: "POST", body: ${body},
        headers: ${JSON.stringify(test.headers ?? {})},
      }).then(r => r.text())`)) === expected,
      `Inspector changed the uploaded bytes for ${test.name}`,
    );
    const {
      params: { requestId, request },
    } = await event(
      "Network.requestWillBeSent",
      (e) => e.params.request.url === url + path,
    );
    if (test.bytes) {
      assert(
        request.postData === undefined,
        `Binary upload exposed replacement text: ${JSON.stringify(request)}`,
      );
      await main.sendError(
        "Network.getRequestPostData",
        { requestId },
        "Unable to serialize binary request body",
      );
    } else {
      assert(request.postData === test.text, "Incorrect inline upload text");
      const post = await send("Network.getRequestPostData", { requestId });
      assert(post.postData === test.text, "Incorrect captured upload text");
    }
    await finishBody(main, requestId, expected);
  }
  assertQuiet();

  const second = await connect(match[1]);
  await second.send("Network.enable");
  assert(
    (await evaluate(fetchText("/both"))) === "recorded body",
    "Fetch with two inspector clients failed",
  );
  const bothId = await waitForBody("/both");
  const {
    params: { requestId: secondId },
  } = await second.event(
    "Network.requestWillBeSent",
    (e) => e.params.request.url === url + "/both",
  );
  assert(secondId === bothId, "Clients observed different request IDs");
  await finishBody(second, secondId, "recorded body");

  assert(
    (await evaluate(`(async () => {
      globalThis.chunkReader = (await fetch(${JSON.stringify(
        url + "/chunks",
      )})).body.getReader();
      let text = "";
      while (text.length < 6) {
        text += new TextDecoder().decode((await chunkReader.read()).value);
      }
      return text;
    })()`)) === "first ",
    "Could not consume the controlled response prefix",
  );
  // Flush the second connection too before inspecting its buffered progress.
  await second.evaluate("undefined");
  let chunkId;
  for (const client of [main, second]) {
    const {
      params: { requestId },
    } = await client.event(
      "Network.requestWillBeSent",
      (e) => e.params.request.url === url + "/chunks",
    );
    if (chunkId === undefined) chunkId = requestId;
    assert(
      requestId === chunkId,
      "Clients observed different chunk request IDs",
    );
    await client.event(
      "Network.responseReceived",
      (e) => e.params.requestId === requestId,
    );
    const progress = takeProgress(client, requestId);
    assert(
      progress.reduce((sum, e) => sum + e.params.dataLength, 0) === 6,
      "Missing buffered-prefix progress",
    );
  }
  const prefix = await send("Network.streamResourceContent", {
    requestId: chunkId,
  });
  assert(atob(prefix.bufferedData) === "first ", "Incorrect buffered prefix");
  await second.sendError(
    "Network.getResponseBody",
    { requestId: chunkId },
    "Response data is not finished yet",
  );
  chunkController.enqueue(new TextEncoder().encode("second"));
  chunkController.close();
  assert(
    (await evaluate(`(async () => {
      let text = "";
      for (;;) {
        const { value, done } = await chunkReader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      delete globalThis.chunkReader;
      return text;
    })()`)) === "second",
    "Could not consume the controlled response suffix",
  );
  for (const client of [main, second]) {
    await client.event(
      "Network.loadingFinished",
      (e) => e.params.requestId === chunkId,
    );
    assertNoTerminal(client, chunkId);
  }
  const streamed = takeProgress(main, chunkId, undefined, true);
  assert(
    streamed.map((e) => atob(e.params.data)).join("") === "second",
    "Streaming client did not receive the suffix payload",
  );
  const bufferedProgress = takeProgress(second, chunkId);
  assert(
    bufferedProgress.reduce((sum, e) => sum + e.params.dataLength, 0) === 6,
    "Buffered client lost suffix progress",
  );
  const completeBody = await second.send("Network.getResponseBody", {
    requestId: chunkId,
  });
  assert(
    completeBody.body === "first second" && !completeBody.base64Encoded,
    "One client's streaming switch consumed the other client's captured body",
  );
  await second.send("Network.disable");
  second.ws.close();
  assertQuiet();
  assert(
    !second.events.some((e) => e.method.startsWith("Network.")),
    "Unexpected Network event on the second client",
  );

  const waitForFailure = async (path) => {
    const {
      params: { requestId },
    } = await event(
      "Network.requestWillBeSent",
      (e) => e.params.request.url === url + path,
    );
    await event(
      "Network.responseReceived",
      (e) => e.params.requestId === requestId,
    );
    const failed = await event(
      "Network.loadingFailed",
      (e) => e.params.requestId === requestId,
    );
    assertNoTerminal(main, requestId);
    takeProgress(main, requestId);
    return failed;
  };
  for (const path of ["/cancel", "/cancel-pending"]) {
    assert(
      await evaluate(`(async () => {
        const ac = new AbortController();
        let timer;
        try {
          const response = await fetch(${JSON.stringify(
            url + path,
          )}, { signal: ac.signal });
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
    const failed = await waitForFailure(path);
    assert(failed.params.canceled === true, `${path} not reported canceled`);
  }
  for (const path of ["/abort", "/abort-pending", "/abort-reason"]) {
    assert(
      await evaluate(`(async () => {
        const ac = new AbortController();
        const response = await fetch(${JSON.stringify(
          url + path,
        )}, { signal: ac.signal });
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
    `fetch(${JSON.stringify(
      url + "/unread",
    )}).then(response => { globalThis.unreadResponse = response; })`,
  );
  const {
    params: { requestId: unreadId },
  } = await event(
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
    !events.some(
      (e) =>
        e.params.requestId === unreadId &&
        (e.method === "Network.dataReceived" ||
          e.method === "Network.loadingFinished"),
    ),
    "Inspector drained an unconsumed response",
  );
  assert(
    (await evaluate(`(async () => {
      const reader = unreadResponse.body.getReader({ mode: "byob" });
      let text = "";
      for (;;) {
        const { value, done } = await reader.read(new Uint8Array(3));
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      delete globalThis.unreadResponse;
      return text;
    })()`)) === "recorded body",
    "BYOB response consumption failed",
  );
  await event(
    "Network.loadingFinished",
    (e) => e.params.requestId === unreadId,
  );
  const captured = takeProgress(main, unreadId, undefined, true)
    .map((e) => atob(e.params.data))
    .join("");
  assert(captured === "recorded body", "Incorrect streamed response capture");
  assertNoTerminal(main, unreadId);
  const denied = await evaluate(
    `fetch("http://127.0.0.2:${server.addr.port}").then(() => "allowed", e => e.name)`,
  );
  assert(denied === "NotCapable", `Unexpected denied fetch result: ${denied}`);
  assertQuiet();

  const wsUrl = `ws://${host}/socket`;
  assert(
    (await evaluate(`new Promise((resolve, reject) => {
    const ws = new WebSocket(${JSON.stringify(wsUrl)});
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ws.send(new Uint8Array([1, 2, 3]));
    ws.onmessage = (e) => { ws.close(); resolve(new Uint8Array(e.data).join(",")); };
    ws.onerror = reject;
  })`)) === "1,2,3",
    "WebSocket echo failed",
  );
  const {
    params: { requestId },
  } = await event("Network.webSocketCreated", (e) => e.params.url === wsUrl);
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
      (await evaluate(`new Promise((resolve, reject) => {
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
      })`)) === "1,2,3,4,5,6,7,8",
      `${type} WebSocket echo failed`,
    );
    const {
      params: { requestId },
    } = await event("Network.webSocketCreated", (e) => e.params.url === wsUrl);
    const {
      params: { response },
    } = await event(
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
    (await evaluate(fetchText("/after"))) === "recorded body",
    "Fetch failed after disable",
  );
  assertQuiet();

  await send("Target.setAutoAttach", {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  });
  const workerSource = `await ${fetchText(
    "/worker",
  )}; setInterval(() => {}, 1000);`;
  const workerUrl = `data:text/javascript,${encodeURIComponent(workerSource)}`;
  await evaluate(
    `globalThis.worker = new Worker(${JSON.stringify(
      workerUrl,
    )}, { type: "module" }); undefined`,
  );
  const {
    params: { sessionId },
  } = await event("Target.attachedToTarget");
  await send("Network.enable", {}, sessionId);
  await send("Runtime.runIfWaitingForDebugger", {}, sessionId);
  await waitForBody("/worker", sessionId);
  await evaluate("worker.terminate()");
  assertQuiet();
  console.log("Network profiling passed");
} finally {
  clearTimeout(timeout);
  for (const client of clients) client.ws.close();
  child.kill();
  await child.status;
  await server.shutdown();
}
