/** @jsx h */
/** @jsxFrag Frag */
const h = (t: any, p: any, ...c: any[]) =>
  "h(" + t + "," + JSON.stringify(p) + "," + c.join("+") + ")";
const Frag = "FRAGMENT";
console.log(<p k="v">hi</p>);
console.log(
  <>
    <span />
  </>,
);
console.log("ok jsx_pragma");
