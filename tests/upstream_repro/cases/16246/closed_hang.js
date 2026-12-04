// Issue 16246: reader.closed never settles when the server closes the
// connection with the declared body incomplete. Bounded by a 3s timer.
const url = Deno.args[0];
const res = await fetch(url);
console.log("status=" + res.status + " content-length=" + res.headers.get("content-length"));
const reader = res.body.getReader();
let settled = false;
const timer = setTimeout(() => {
  console.log("RESULT=reader.closed DID NOT SETTLE within 3000ms (hang)");
  Deno.exit(42);
}, 3000);
try {
  await reader.closed;
  settled = true;
  console.log("RESULT=reader.closed resolved");
} catch (e) {
  settled = true;
  console.log("RESULT=reader.closed rejected: " + String(e));
}
clearTimeout(timer);
if (!settled) Deno.exit(43);
