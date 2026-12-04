function fruitDecorator(a: any) {
  return a;
}

namespace Basket {
  @fruitDecorator
  export class Apple {}
}

const a = new Basket.Apple();
console.log("constructed", a.constructor.name);
