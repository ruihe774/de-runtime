const base = Deno.env.get("BASE_URL");
const a = await fetch(`${base}/app-A/foo.json`, {
  headers: { "Authorization": "Bearer app-a-token", "Content-Type": "application/json" },
});
const aData = await a.json();
console.log("A", a.status, JSON.stringify(aData));
const b = await fetch(`${base}/app-B/bar.json`, {
  headers: { "Authorization": "Bearer app-b-token" },
});
const bData = await b.json();
console.log("B", b.status, JSON.stringify(bData));
console.log("GET_OK");
