// Issue 13058: consume a fetch response and print either its size or the error.
// Kept deliberately explicit so the failure stage (fetch vs body read) is visible.
const url = Deno.args[0];

function report(stage, e) {
  console.log(`FETCH_ERROR stage=${stage} name=${e.name}`);
  console.log(`FETCH_ERROR message=${e.message}`);
}

let res;
try {
  res = await fetch(url);
} catch (e) {
  report("fetch", e);
  Deno.exit(3);
}
console.log(`STATUS status=${res.status}`);

try {
  const body = await res.text();
  console.log(`OK status=${res.status} bytes=${new TextEncoder().encode(body).length}`);
} catch (e) {
  report("body", e);
  Deno.exit(3);
}
