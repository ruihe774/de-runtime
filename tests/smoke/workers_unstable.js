new Worker("data:text/javascript,", {
  type: "module",
  deno: { permissions: { read: true } },
});
