interface Shape {
  name: string;
}
type Id = number;

function fail(shape: Shape, id: Id): never {
  throw new Error(`boom ${shape.name} ${id}`, {
    cause: new TypeError("inner"),
  });
}

await Promise.resolve();
fail({ name: "x" }, 1);
