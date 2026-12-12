// Issue 10989: fetch must retry a 421 response received on a reused
// connection on a new connection (WHATWG Fetch step 15). /one establishes the
// pooled connection; /two then answers 421 on the reused connection.
const base = Deno.args[0];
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
