const t = new Bun.Transpiler({ loader: "js" });
const out = t.transformSync(
  `function logged(v,c){return v}\n@logged class Greeter { greet(){return "hi"} }\nconsole.log(new Greeter().greet())`,
);
console.log(Object.keys(out), JSON.stringify(out).slice(0, 1000));
