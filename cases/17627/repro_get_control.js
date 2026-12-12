const base = Deno.env.get("BASE_URL");
const client = Deno.createHttpClient({ poolMaxIdlePerHost: 0 });
const a = await fetch(`${base}/app-A/foo.json`, {
  client, headers: { "Authorization": "Bearer app-a-token" },
});
console.log("A", a.status, JSON.stringify(await a.json()));
const b = await fetch(`${base}/app-B/bar.json`, {
  client, headers: { "Authorization": "Bearer app-b-token" },
});
console.log("B", b.status, JSON.stringify(await b.json()));
console.log("GET_CONTROL_OK");
