const base = Deno.env.get("BASE_URL");
const a = await fetch(`${base}/app-A/foo.json`, {
  headers: { "Authorization": "Bearer app-a-token" },
});
console.log("A", a.status, JSON.stringify(await a.json()));
const body = new ReadableStream({
  start(c) { c.enqueue(new TextEncoder().encode("payload")); c.close(); },
});
try {
  const b = await fetch(`${base}/app-B/bar.json`, {
    method: "POST", body, duplex: "half",
    headers: { "Authorization": "Bearer app-b-token", "Content-Type": "application/json" },
  });
  console.log("B", b.status, JSON.stringify(await b.json()));
  console.log("STREAM_OK");
} catch (e) {
  console.log("STREAM_ERROR", e.name, JSON.stringify(e.message), "cause=", e.cause && (e.cause.name + ": " + e.cause.message));
  Deno.exit(3);
}
