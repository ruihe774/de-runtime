function logged(value, context) {
  console.log(
    "decorator called:",
    context.kind,
    context.name,
    "addInitializer:",
    typeof context.addInitializer,
    "metadata:",
    typeof context.metadata,
  );
  if (context.kind === "class") {
    return class extends value {
      greet() {
        return "hello from subclass";
      }
    };
  }
  return value;
}
@logged
class Greeter {
  greet() {
    return "hello";
  }
}
console.log("greet:", new Greeter().greet());
console.log(
  "Symbol.metadata:",
  typeof Symbol.metadata,
  "class metadata set:",
  typeof Symbol.metadata === "symbol"
    ? Greeter[Symbol.metadata] !== undefined
    : "n/a",
);
