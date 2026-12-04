namespace Basket {
  export class Apple {}
}
const a = new Basket.Apple();
console.log("constructed", a.constructor.name);
