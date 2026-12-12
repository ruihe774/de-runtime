// Issue 35230: new Response([1,2,3]).text() should coerce the array to "1,2,3"
try {
  const result = await new Response([1, 2, 3]).text();
  console.log("RESULT:", JSON.stringify(result));
} catch (e) {
  console.log("THREW:", e && e.name + ": " + e.message);
}
try {
  const r2 = await new Request("https://example.com/", { method: "POST", body: [1, 2, 3] });
  console.log("REQUEST-OK", r2.headers.get("content-type"));
} catch (e) {
  console.log("REQUEST-THREW:", e && e.name + ": " + e.message);
}
