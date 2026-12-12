// Bounded instrumentation of the reported unbounded BlobStore growth: create
// 160 Blobs of 1 MiB (160 MiB total) one at a time, drop each source
// Uint8Array, force GC, and sample the process memory. If the store enforced a
// limit (or the data lived in the V8 heap) the samples would stop growing or
// hit an error; instead RSS tracks the Blob bytes.
const MB = 1024 * 1024;
const N = 160;
const blobs = [];
const samples = [];
const start = Deno.memoryUsage();
for (let i = 0; i < N; i++) {
  const data = new Uint8Array(MB);
  blobs.push(new Blob([data]));
  if (i % 40 === 39) {
    if (typeof gc === "function") gc();
    samples.push({ blobs: i + 1, ...Deno.memoryUsage() });
  }
}
console.log("START " + JSON.stringify(start));
for (const s of samples) console.log("SAMPLE " + JSON.stringify(s));
console.log("BLOB_TOTAL=" + blobs.reduce((a, b) => a + b.size, 0));
console.log("BLOB_COUNT=" + blobs.length);
