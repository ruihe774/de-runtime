// Auto-accessors come from the TC39 decorators proposal; V8 does not parse
// them, so they are lowered to a private field with a getter and a setter.
class Counter {
  accessor count = 0;
}

console.log(new Counter().count);
