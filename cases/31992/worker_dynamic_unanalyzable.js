// Dynamic import built from a non-literal expression: not statically
// analyzable, so the worker's own import permissions are checked at runtime.
try {
  const spec = "" + "http://127.0.0.1:18931/mod.js";
  const { msg } = await import(spec);
  self.postMessage("ok: " + msg);
} catch (e) {
  self.postMessage("error: " + e.name + ": " + e.message);
}
self.close();
