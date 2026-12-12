// Issue 36809: Deno.serve shutdown() makes in-flight request bodies unreadable (BadResource).
const encoder = new TextEncoder();

const trickle = new ReadableStream<Uint8Array>({
  start: (controller) => {
    controller.enqueue(encoder.encode('{"value":"'));
    const timer = setInterval(() => {
      try {
        controller.enqueue(encoder.encode(" "));
      } catch {
        clearInterval(timer);
      }
    }, 250);
  },
});

const server = Deno.serve(
  { port: 0, hostname: "127.0.0.1", onListen: () => {} },
  async (request) => {
    const body = request.json();
    body.catch(() => {});

    server.shutdown();

    const stillReading = new Promise<string>((resolve) =>
      setTimeout(() => resolve("body still being read after 1500 ms (expected)"), 1500)
    );

    const outcome = await Promise.race([
      body.then(() => "body parsed", (error: unknown) => `body read failed: ${error}`),
      stillReading,
    ]);

    return new Response(outcome);
  },
);

const response = await fetch(`http://127.0.0.1:${server.addr.port}/`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: trickle,
  duplex: "half",
} as RequestInit);

console.log(`${Deno.version.deno}: ${await response.text()}`);
Deno.exit(0);
