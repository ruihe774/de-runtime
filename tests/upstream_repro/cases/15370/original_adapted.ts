// Issue 15370 original test.ts, unchanged in substance:
// print the TZ env var and the current Date.
console.log(Deno.env.get(`TZ`));
console.log(new Date().toString());
