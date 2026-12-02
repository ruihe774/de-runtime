/** @jsx h */
export const h = (tag: string, _props: unknown, ...children: unknown[]) =>
  `<${tag}>${children.join("")}</${tag}>`;
export const el = <i>y</i>;
