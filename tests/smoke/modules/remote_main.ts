/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { value } from "http://127.0.0.1:18431/remote.ts";
console.log("remote", value);
