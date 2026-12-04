// Positive control for issue 10989: the same /two endpoint answers 200 when
// the request is the first on a fresh connection, so the 421 in the repro is
// specifically the reused-connection case that Fetch step 15 says to retry.
const base = Deno.args[0];
const first = await fetch(base + "/two");
console.log(JSON.stringify({ status: first.status, body: await first.text() }));
