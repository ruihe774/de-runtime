/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import data from "./data.json" with { type: "bytes" };
console.log(data);
