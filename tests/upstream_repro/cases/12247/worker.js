const src = "postMessage('worker-ok');";
const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
console.log("url=" + url);
const w = new Worker(url, { type: "module" });
URL.revokeObjectURL(url);
const result = await new Promise((resolve) => {
  const t = setTimeout(() => resolve("timeout"), 3000);
  w.onmessage = (e) => { clearTimeout(t); resolve("message:" + e.data); };
  w.onerror = (e) => { clearTimeout(t); resolve("error:" + (e.message || e.type)); };
});
console.log("worker result: " + result);
w.terminate();
if (!result.startsWith("message:")) Deno.exitCode = 4;
