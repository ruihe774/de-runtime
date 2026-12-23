// A decorator that throws: the stack trace names the original lines.
function fail(_value: unknown, _context: ClassMethodDecoratorContext): void {
  throw new Error("from decorator");
}

class A {
  @fail m() {}
}
new A();
