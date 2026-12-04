onmessage = async () => {
  // Statically analyzable literal specifier.
  try {
    const m = await import("http://127.0.0.1:__PORT__/mod_lit.js");
    console.log("LITERAL_IMPORT_OK", m.ok);
  } catch (e) {
    console.log("LITERAL_IMPORT_ERR", String(e.message).split("\n")[0]);
  }
  // Not statically analyzable (variable specifier).
  const spec = "http://127.0.0.1:__PORT__/mod_dyn.js";
  try {
    const m = await import(spec);
    console.log("NONANALYZABLE_IMPORT_OK", m.ok);
  } catch (e) {
    console.log("NONANALYZABLE_IMPORT_ERR", String(e.message).split("\n")[0]);
  }
  postMessage("done");
  self.close();
};
