// Adapted from denoland/deno#31990. The original ran `deno` (all permissions)
// and used a real socks5h proxy. tokio-socks validates the credential lengths
// before it connects, so a loopback address with no listener is enough to
// distinguish "credentials rejected" from "connect failed".
//
// Case 1: password "" (explicitly empty) -> expected to work per the issue.
// Case 2: password omitted (defaults to "") -> same.
// Case 3 (control): non-empty password -> validation passes and the fetch
//         fails later with a connection error (no proxy is listening).

const target = "http://127.0.0.1:18080/";

async function probe(label, basicAuth) {
  try {
    const client = Deno.createHttpClient({
      proxy: { url: "socks5h://127.0.0.1:18081", basicAuth },
    });
    try {
      await fetch(target, { client });
      console.log(label, "-> fetch unexpectedly succeeded");
    } finally {
      client.close();
    }
  } catch (e) {
    let cause = e.cause;
    let causeMsg = cause ? `${cause.name ?? "Error"}: ${cause.message}` : "(none)";
    console.log(label, "->", e.name + ":", e.message, "| cause:", causeMsg);
  }
}

await probe("empty password  ", { username: "a", password: "" });
await probe("omitted password", { username: "a" });
await probe("control non-empty", { username: "a", password: "x" });
