// TC39 decorator semantics: an addInitializer obtained from the context of a
// decorator that then throws must remain callable afterwards. Per the
// proposal, the function is still valid (the class definition failed, but the
// initializer callback itself is not invalidated).
let addInitializer: any;
function dec(_value: any, ctx: any) {
  throw { addInitializer } = ctx;
}
try {
  class A {
    @dec m() {}
  }
  console.log("class definition unexpectedly succeeded");
} catch (e) {
  console.log("decorator threw:", (e as any)?.constructor?.name ?? typeof e);
}
console.log("typeof addInitializer:", typeof addInitializer);
try {
  const result = addInitializer(() => {});
  console.log("addInitializer call succeeded:", result);
} catch (e) {
  console.log("addInitializer call threw:", (e as Error).name + ": " + (e as Error).message);
}
