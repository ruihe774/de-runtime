// Adapted from issue 37153: fetch a loopback URL; permission denial is printed.
try {
  const res = await fetch(Deno.args[0]);
  console.log("status=" + res.status);
} catch (e) {
  console.log("caught: " + String(e));
}
