/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// TypeScript decorators are transpiled with TC39 (`Ecma`) semantics, as
// upstream does without a tsconfig: a class decorator gets the class and a
// context object (the legacy TypeScript ones get no context).
function logged<T extends new (...args: never[]) => unknown>(
  value: T,
  context: { kind: string; name: string },
): T {
  console.log("decorator", context.kind, context.name);
  return value;
}

@logged
class Greeter {
  greet() {
    return "hello";
  }
}

console.log(new Greeter().greet());
