// Positive control / companion: reading the body surfaces the truncation.
const url = Deno.args[0];
const res = await fetch(url);
const reader = res.body.getReader();
const readResult = await (async () => {
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { console.log("read: done=true"); break; }
      console.log("read: " + value.byteLength + " bytes");
      chunks.push(value);
    }
    return "read-loop completed";
  } catch (e) {
    return "read-loop threw: " + String(e);
  }
})();
console.log("RESULT=" + readResult);
try {
  await Promise.race([
    reader.closed,
    new Promise((_, rej) => setTimeout(() => rej(new Error("closed did not settle in 2000ms")), 2000)),
  ]);
  console.log("reader.closed resolved after read");
} catch (e) {
  console.log("reader.closed after read: " + String(e));
}
