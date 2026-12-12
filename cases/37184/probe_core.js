const internal = Deno[Deno.internal];
console.log("internal keys:", internal && Object.keys(internal).slice(0, 50));
const core = internal?.core;
console.log("core type:", typeof core);
if (core) {
  const keys = Object.keys(core);
  console.log("core has AsyncVariable:", keys.includes("AsyncVariable"));
  console.log("core has getAsyncContext:", keys.includes("getAsyncContext"));
  console.log("core has setAsyncContext:", keys.includes("setAsyncContext"));
  console.log("core has scopeAsyncContext:", keys.includes("scopeAsyncContext"));
  console.log("core has kNoAsyncContextRestore:", typeof core.kNoAsyncContextRestore);
  if (keys.includes("AsyncVariable")) {
    const av = new core.AsyncVariable();
    console.log("av methods:", Object.getOwnPropertyNames(Object.getPrototypeOf(av)));
    console.log("av.get() before:", av.get());
    const prev = av.enter("HELLO");
    console.log("av.get() inside:", av.get(), "prev=", prev);
    core.setAsyncContext(prev);
    console.log("av.get() after restore:", av.get());
  }
}
