const port = Number(Deno.args[0]);
const t0 = Date.now();
const records = await Deno.resolveDns("example.test", "A", {
  nameServer: { ipAddr: "127.0.0.1", port },
});
const elapsed = Date.now() - t0;
console.log("records", JSON.stringify(records));
console.log("elapsed_ms", elapsed);
