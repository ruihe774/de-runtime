// Issue 37157: body extraction must not use overridable toString / Symbol.iterator.
const params = new URLSearchParams("a=1");
params.toString = () => "wrong=1";

const form = new FormData();
form.append("a", "1");
form[Symbol.iterator] = () => [["wrong", "1"]][Symbol.iterator]();

for (const body of [params, form]) {
  const request = new Request("https://example.com/", { method: "POST", body });
  const response = new Response(body);
  for (const result of [request, response]) {
    const names = [...(await result.formData()).keys()];
    console.log(body.constructor.name, result.constructor.name, names.join());
  }
}
