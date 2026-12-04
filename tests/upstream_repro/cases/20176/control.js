// Positive control for issue 20176: a local .json file with the same content
// and attribute imports fine, isolating the extension/media-type handling.
import data from "./data.json" with { type: "json" };
console.log("json import succeeded:", data.hello);
