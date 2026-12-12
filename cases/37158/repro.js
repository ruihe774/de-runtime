// ResponseInit dictionary member read order / duplicate reads.
// Web IDL: each member read once, lexicographic order: headers, status, statusText.
function recording(calls) {
  return {
    get headers() { calls.push("headers"); return {}; },
    get status() { calls.push("status"); return 200; },
    get statusText() { calls.push("statusText"); return "OK"; },
  };
}

const constructed = [];
new Response(null, recording(constructed));
console.log("new Response:", constructed.join(", "));

const json = [];
Response.json(null, recording(json));
console.log("Response.json:", json.join(", "));

try {
  new Response(null, {
    get headers() { throw new Error("headers"); },
    get status() { throw new Error("status"); },
  });
} catch (error) {
  console.log("first error:", error.message);
}
