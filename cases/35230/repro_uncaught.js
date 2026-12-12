// Issue 35230 original snippet, uncaught.
const result = await new Response([1, 2, 3]).text();
console.log(result);
