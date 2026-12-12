// Fresh-h2-session control for issue 10989: /two is the first stream on the
// session, so the server answers 200; the repro's 421 is specifically the
// reused-session case.
const base = Deno.args[0].replace(/\/$/, "");
const res = await fetch(base + "/two");
console.log(JSON.stringify({ status: res.status, body: await res.text() }));
