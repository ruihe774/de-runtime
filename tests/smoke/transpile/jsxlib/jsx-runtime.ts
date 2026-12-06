export const Fragment = "Frag";
export function jsx(t: any, p: any, key?: any) {
  return (
    "jsx(" +
    t +
    "," +
    JSON.stringify(p) +
    (key === undefined ? "" : ",key=" + key) +
    ")"
  );
}
export function jsxs(t: any, p: any, key?: any) {
  return "jsxs(" + t + "," + JSON.stringify(p) + ")";
}
