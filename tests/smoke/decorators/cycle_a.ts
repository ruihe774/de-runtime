// Imports `cycle_b.ts`, which imports back and, while this module's body has
// not run, calls the hoisted function below: its decorated class must find the
// inlined helpers.
import { early } from "./cycle_b.ts";

export function decorate(): string {
  const tag = (value: { tag?: string }, context: ClassDecoratorContext) => {
    value.tag = context.name;
  };
  @tag
  class Early {}
  return (Early as { tag?: string }).tag!;
}

export const cycle = early;

function tagged(value: { tag?: string }, _context: ClassDecoratorContext) {
  value.tag = "Default";
}
export default
@tagged
class {}
