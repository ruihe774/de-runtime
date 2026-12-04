/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// A `.d.ts` file is transpiled to an empty module like every TypeScript file
// (it used to be run as JavaScript, so its declarations were a syntax error).
import "./types.d.ts";
console.log("declaration imported");
