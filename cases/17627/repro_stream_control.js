const base = Deno.env.get("BASE_URL");
const client = Deno.createHttpClient({ poolMaxIdlePerHost: 0 });
const a = await fetch(`${base}/app-A/foo.json`, {
  client, headers: { "Authorization": "Bearer app-a-token" },
});
console.log("A", a.status, JSON.stringify(await a.json()));
const body = new ReadableStream({
  start(c) { c.enqueue(new TextEncoder().encode("payload")); c.close(); },
});
try {
  const b = await fetch(`${base}/app-B/bar.json`, {
    client, method: "POST", body, duplex: "half",
    headers: { "Authorization": "Bearer app-b-token", "Content-Type": "application/json" },
  });
  console.log("B", b.status, JSON.stringify(await b.json()));
  console.log("STREAM_CONTROL_OK");
} catch (e) {
  console.log("STREAM_CONTROL_ERROR", e.name, e.message);
  Deno.exit(3);
}
