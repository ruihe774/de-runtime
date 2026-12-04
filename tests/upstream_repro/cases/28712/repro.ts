// Issue 28712: Stage 3 class-field decorator returning an initializer that
// calls Object.defineProperty to replace the data field with an accessor.
// The decorator and class are the issue's preview code, with a small driver.

function InstanceProperty() {
  return function (_value: unknown, context: ClassFieldDecoratorContext) {
    const { name } = context;
    const dataPropertyName = `__${String(name)}`;

    return function (this: any, initialValue: unknown) {
      this[dataPropertyName] = initialValue;

      Object.defineProperty(this, name, {
        get() {
          console.log(`Reading and returning value for property ${String(name)}, ${this[dataPropertyName]}`);
          return this[dataPropertyName];
        },
        set(newValue) {
          console.log(`Setting value for property ${String(name)} to ${newValue}`);
          this[dataPropertyName] = newValue;
        },
        enumerable: true,
        configurable: true,
      });

      return undefined;
    };
  };
}

class Example {
  @InstanceProperty()
  value: unknown = 42;
}

const instance = new Example();
const desc = Object.getOwnPropertyDescriptor(instance, "value");
console.log("has getter:", typeof desc?.get === "function", "has setter:", typeof desc?.set === "function");
console.log(
  "descriptor:",
  JSON.stringify(desc, (_key, v) => (typeof v === "function" ? "function" : v)),
);
console.log("backing __value:", (instance as any).__value);
console.log("read:", instance.value);
(instance as any).value = 100;
console.log("after set:", instance.value);
