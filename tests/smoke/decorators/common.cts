// A .cts module, for which the transformer would `require` its helpers.
function tag(_value: unknown, context: ClassDecoratorContext) {
  (globalThis as { commonTag?: string }).commonTag = context.name;
}
@tag
class Common {}
new Common();
