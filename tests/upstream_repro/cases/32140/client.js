// Issue 32140: with a client created using allowHost, a user-supplied `host`
// header must agree with the HTTP/2 :authority pseudo-header. Deno is expected
// (per RFC 9113 section 8.3.1 and the issue) to send :authority = example.net;
// the reported defect is :authority = the URL host while host = example.net.
const url = Deno.args[0];
const mode = Deno.args[1] ?? "allow";
const options = mode === "allow" ? { allowHost: true } : {};
const client = Deno.createHttpClient(options);
try {
  const res = await fetch(url, { client, headers: { host: "example.net" } });
  console.log(JSON.stringify({ status: res.status, body: await res.text() }));
} finally {
  client.close();
}
