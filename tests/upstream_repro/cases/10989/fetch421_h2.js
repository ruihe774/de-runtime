// Issue 10989 over HTTP/2: /one establishes the h2 session; /two is then
// answered 421 on the reused session. Fetch step 15 says to retry on a new
// connection, which would create a second session and get 200 for /two.
const base = Deno.args[0].replace(/\/$/, "");
const first = await fetch(base + "/one");
const firstBody = await first.text();
const second = await fetch(base + "/two");
const secondBody = await second.text();
console.log(JSON.stringify({
  first: first.status,
  firstBody,
  second: second.status,
  secondBody,
}));
