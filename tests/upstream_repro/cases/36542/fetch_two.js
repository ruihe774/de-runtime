// Issue 36542 probe: a second fetch to the same origin after the first
// response. In "normal" mode the server answers both requests on the kept-alive
// connection; in "blackhole" mode the server answers only the first request and
// then stops reading, emulating a connection whose peer silently disappeared
// (the closest local analogue of an IP change). The second fetch is bounded.
const port = Deno.args[0];
const url = `http://127.0.0.1:${port}/`;

const t0 = performance.now();
const r1 = await fetch(url);
const b1 = await r1.text();
console.log(
  `fetch1 ok status=${r1.status} body=${b1} in ${(performance.now() - t0).toFixed(0)}ms`,
);

const t1 = performance.now();
try {
  const r2 = await fetch(url, { signal: AbortSignal.timeout(2000) });
  const b2 = await r2.text();
  console.log(
    `fetch2 ok status=${r2.status} body=${b2} in ${(performance.now() - t1).toFixed(0)}ms`,
  );
} catch (e) {
  console.log(
    `fetch2 failed after ${(performance.now() - t1).toFixed(0)}ms: ${e.name}: ${e.message}`,
  );
}
