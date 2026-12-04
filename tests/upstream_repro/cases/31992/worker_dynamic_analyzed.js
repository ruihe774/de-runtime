// A literal dynamic import of the same specifier is recorded as statically
// analyzable; the later non-literal import of the same URL then reuses it.
(async () => await import("http://127.0.0.1:18931/mod.js"));
try {
  const spec = "" + "http://127.0.0.1:18931/mod.js";
  const { msg } = await import(spec);
  self.postMessage("ok: " + msg);
} catch (e) {
  self.postMessage("error: " + e.name + ": " + e.message);
}
self.close();
