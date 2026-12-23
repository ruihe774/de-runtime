const React = {
  createElement: (type: string, props: { name: string }) =>
    `${type}:${props.name}`,
};
let name = "";
function record(_value: unknown, context: ClassDecoratorContext) {
  name = context.name!;
}
@record
class View {}
new View();
export const element: string = <div name={name} />;
