/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Decorators where a module's helpers could go missing: a decorated class
// called during a circular import, in an `export default`, in a .cts, .tsx,
// data: or blob: module, and in a worker.
import { assertEquals as equal } from "./assert.ts";
import Default, { cycle } from "./decorators/cycle_a.ts";
import "./decorators/common.cts";
import { element } from "./decorators/view.tsx";

equal((Default as { tag?: string }).tag, "Default");
equal(cycle, "Early");
equal((globalThis as { commonTag?: string }).commonTag, "Common");
equal(element, "div:View");

const source = `
const tag = (value: any, context: any) => { value.tag = context.name; };
@tag export class Remote {}
`;
const data = await import(
  "data:application/typescript," + encodeURIComponent(source)
);
equal(data.Remote.tag, "Remote");
const url = URL.createObjectURL(
  new Blob([source], { type: "application/typescript" }),
);
equal((await import(url)).Remote.tag, "Remote");

const worker = new Worker(
  "data:application/typescript," +
    encodeURIComponent(source + "postMessage((Remote as any).tag);"),
  { type: "module" },
);
equal(
  await new Promise((resolve) => (worker.onmessage = (e) => resolve(e.data))),
  "Remote",
);
worker.terminate();

console.log("ok decorator modules");
