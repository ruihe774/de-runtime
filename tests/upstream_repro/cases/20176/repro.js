// Issue 20176: import a local .geojson file with a JSON import attribute.
// Adapted from the issue body: no remote server is needed; the report itself
// used a local .geojson file. A .json import is the positive control.
import data from "./data.geojson" with { type: "json" };
console.log("geojson import succeeded:", data.hello);
