// URLPattern.test / exec vs a plain RegExp on the same pathname.
// Adapted from denoland/deno#19861: the original used `Deno.bench` and a
// remote import of path_to_regexp; both are unavailable in this fork, so we
// time the two operations directly with performance.now().
//
// NOTE: the supplied binary is a debug build, so native-op costs are inflated
// relative to a release build. The comparison is still like-for-like within
// one process: both sides run as JS, one calls into the URLPattern op.

const WARM = 5_000;

function bench(name, fn, n) {
  for (let i = 0; i < WARM; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  const dt = performance.now() - t0;
  const ns = (dt * 1e6) / n;
  console.log(`${name}\t${ns.toFixed(1)} ns/iter\ttotal ${dt.toFixed(1)} ms`);
  return ns;
}

const url = "http://localhost/";
const path = "/";

const urlPattern = new URLPattern("/", "http://localhost/");
const regexp = /^\/$/;

const pTest = bench("URLPattern.test", () => {
  if (urlPattern.test(url)) {
    // do nothing
  }
}, 50_000);
const rTest = bench("RegExp.test      ", () => {
  if (regexp.test(path)) {
    // do nothing
  }
}, 50_000);

const pExec = bench("URLPattern.exec", () => {
  const m = urlPattern.exec(url);
  if (m) {
    // do nothing
  }
}, 50_000);

const pCtor = bench("URLPattern ctor", () => {
  new URLPattern("/", "http://localhost/");
}, 5_000);
const rCtor = bench("RegExp ctor      ", () => {
  new RegExp("^/$");
}, 5_000);

console.log(JSON.stringify({
  test_ratio: +(pTest / rTest).toFixed(1),
  exec_ratio: +(pExec / rTest).toFixed(1),
  ctor_ratio: +(pCtor / rCtor).toFixed(1),
  exec_ns: +pExec.toFixed(1),
}));
