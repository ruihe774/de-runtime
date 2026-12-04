// Issue 21749: sequential body reads over a pooled HTTP/2 connection.
// Adapted from the original paging loop: no remote API, same request/body-read
// pattern against a local h2 server. Prints progress every 20 responses.
const url = Deno.args[0];
const total = Number(Deno.args[1] ?? "300");
const mode = Deno.args[2] ?? "default";

let client;
if (mode === "h1") {
  client = Deno.createHttpClient({ http2: false });
} else if (mode === "no_pool") {
  client = Deno.createHttpClient({ http2: true, poolMaxIdlePerHost: 0 });
}

const started = Date.now();
let bytes = 0;
for (let page = 1; page <= total; page++) {
  const res = await fetch(url, client ? { client } : undefined);
  if (!res.ok) {
    console.log(`HTTP_STATUS ${res.status} at page ${page}`);
    break;
  }
  const buf = await res.arrayBuffer();
  bytes += buf.byteLength;
  if (page % 20 === 0 || page === total) {
    console.log(
      `page=${page} bytes=${buf.byteLength} total_bytes=${bytes} elapsed_ms=${
        Date.now() - started
      }`,
    );
  }
}
console.log(`DONE pages=${total} total_bytes=${bytes}`);
if (client) client.close();
