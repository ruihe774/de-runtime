// A .cts module: an ES module like any other, decorators included.
function tag(_value: unknown, context: ClassDecoratorContext) {
  (globalThis as { commonTag?: string }).commonTag = context.name;
}
@tag
class Common {}
new Common();
