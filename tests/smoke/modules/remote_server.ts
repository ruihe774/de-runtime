// deno-lint-ignore-file no-console
Deno.serve(
  {
    port: 18431,
    onListen() {
      console.log("listening");
    },
  },
  () =>
    new Response("export const value: number = 7;", {
      headers: { "content-type": "application/typescript" },
    }),
);
