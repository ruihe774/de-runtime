// Issue 37006: fetch abort can lose streaming body cancellation after the
// Response is garbage collected. Adapted from the issue's plain-JS repro.
const encoder = new TextEncoder();
for (const keepResponse of [false, true]) {
  const cancelled = Promise.withResolvers();
  let serverBody;
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, () =>
    new Response(new ReadableStream({
      start(controller) {
        serverBody = controller;
        controller.enqueue(encoder.encode("hello"));
      },
      cancel() {
        cancelled.resolve();
      },
    }))
  );
  const aborter = new AbortController();
  const { ref, reader, retained } = await (async () => {
    const response = await fetch(
      `http://${server.addr.hostname}:${server.addr.port}`,
      { signal: aborter.signal },
    );
    return {
      ref: new WeakRef(response),
      reader: response.body.getReader(),
      retained: keepResponse ? response : undefined,
    };
  })();
  await reader.read();
  const pending = reader.read();
  void pending.catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  Reflect.get(globalThis, "gc")();
  await new Promise((resolve) => setTimeout(resolve, 0));
  Reflect.get(globalThis, "gc")();
  console.log({ keepResponse, responseAlive: !!ref.deref() });
  aborter.abort();
  let timer;
  try {
    await Promise.race([
      cancelled.promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("server never cancelled")), 1000);
      }),
    ]);
    console.log("cancelled");
  } catch (error) {
    console.log(String(error));
    serverBody.close();
  } finally {
    clearTimeout(timer);
  }
  if (keepResponse) console.log(retained.status);
  await pending.catch(() => undefined);
  reader.releaseLock();
  await server.shutdown();
}
