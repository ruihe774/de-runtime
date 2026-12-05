/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
import { greet } from "./lib.ts";
import data from "./data.json" with { type: "json" };
import { alias } from "alias";
import { fromData } from "data:text/javascript,export const fromData = 'data-url';";
import { h } from "./jsx.tsx";

interface Person {
  name: string;
}
enum Color {
  Red = 1,
  Green,
}
const p: Person = { name: "ts" };
console.log(
  greet(p.name),
  data.value,
  Color.Green,
  alias,
  fromData,
  h("b", null, "x"),
);
