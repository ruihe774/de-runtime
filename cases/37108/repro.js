// Minimal repro: structuredClone of non-serializable platform objects.
// Expected per HTML StructuredSerializeInternal: DataCloneError for every
// platform object that is not [Serializable], at any nesting depth.
const cases = {
  "Event": new Event("test"),
  "EventTarget": new EventTarget(),
  "AbortSignal": AbortSignal.abort(),
  "TextEncoder": new TextEncoder(),
  "Response(top)": new Response(),
  "nested Response": { response: new Response() },
  "nested URL": { url: new URL("https://example.com/") },
  "nested Headers": { headers: new Headers() },
  "URLSearchParams(top)": new URLSearchParams("a=1"),
};

for (const [name, value] of Object.entries(cases)) {
  try {
    const cloned = structuredClone(value);
    let rendered;
    try {
      rendered = JSON.stringify(cloned);
    } catch {
      rendered = String(cloned);
    }
    console.log(`${name}: cloned ${rendered}`);
  } catch (error) {
    console.log(`${name}: ${error.name}`);
  }
}
