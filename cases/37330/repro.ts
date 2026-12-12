const body = "x".repeat(200);

async function trial(headerBytes: number): Promise<string> {
  let entered!: () => void;
  const enteredP = new Promise<void>((r) => (entered = r));
  let aborted!: () => void;
  const abortedP = new Promise<void>((r) => (aborted = r));
  const stop = new AbortController();
  const server = Deno.serve(
    { port: 0, onListen() {}, signal: stop.signal },
    async (req) => {
      await req.text();
      req.signal.addEventListener("abort", () => aborted());
      entered();
      return new Promise<Response>(() => {}); // never answers
    },
  );
  const head = `POST / HTTP/1.1\r\nhost: localhost\r\nx-pad: ${
    "a".repeat(headerBytes)
  }\r\ncontent-length: ${body.length}\r\n\r\n`;
  const conn = await Deno.connect({ port: server.addr.port });
  await conn.write(new TextEncoder().encode(head + body));
  await enteredP;
  conn.close(); // the client goes away
  const result = await Promise.race([
    abortedP.then(() => "aborted"),
    new Promise<string>((r) => setTimeout(() => r("NOT ABORTED"), 500)),
  ]);
  stop.abort();
  return `${head.length + body.length} bytes: ${result}`;
}

for (const n of [200, 260, 300, 400, 460, 500, 600]) console.log(await trial(n));
Deno.exit(0);
