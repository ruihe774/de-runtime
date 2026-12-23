import { fromCts } from "./ext_cts.cts";
import type { X } from "./ext_cts.cts";
const x: X = { v: 1 };
export const m: number = 1;
console.log(typeof fromCts, x.v, import.meta.url.endsWith("ext_mts.mts"));
console.log("ok mts");
