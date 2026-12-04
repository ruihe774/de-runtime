const React = {
  createElement: (t: any, p: any, ...c: any[]) => ({
    t: typeof t === "string" ? t : (t.name ?? String(t)),
    p,
    c,
  }),
  Fragment: "FRAG",
};
function Comp(props: { n: number }) {
  return <b>{props.n}</b>;
}
const el = (
  <div id="a" class={"x" + 1}>
    text {1 + 1}
    <Comp n={3} />
    <></>
  </div>
);
console.log(JSON.stringify(el));
console.log(
  JSON.stringify(
    <>
      <i />
    </>,
  ),
);
console.log(JSON.stringify(<a {...{ k: 1 }} z="2" />));
console.log("ok jsx_classic");
