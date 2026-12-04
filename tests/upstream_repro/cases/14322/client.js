// Fetch a loopback URL whose server answers with a 302 carrying a raw UTF-8
// Location header. A browser decodes the header as UTF-8 and requests the
// percent-encoded path, which the server answers with 200.
const port = Deno.args[0];
async function probe(path) {
  const url = `http://127.0.0.1:${port}${path}`;
  try {
    const response = await fetch(url);
    console.log(`${path} -> status:`, response.status, "redirected:", response.redirected);
    console.log(`${path} -> body:`, (await response.text()).trim());
  } catch (error) {
    console.log(`${path} -> error:`, error.name + ": " + error.message);
  }
}
// Negative case: raw UTF-8 Location header.
await probe("/start");
// Positive control: the same target sent as an ASCII percent-encoded Location.
await probe("/control");
