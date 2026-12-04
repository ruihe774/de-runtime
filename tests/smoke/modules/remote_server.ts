/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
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
