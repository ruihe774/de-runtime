/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// The on-disk module cache (cli/remote.rs): entries are named after the
// SHA-256 of the URL, a body is only used with a record that matches it, a
// broken or missing record means a new download (whose redirects are checked
// again), and unusable responses are not cached. Runs de-runtime children
// with their own DE_RUNTIME_DIR against a local server.
import { assert, assertEquals } from "./assert.ts";

const js = { "content-type": "text/javascript" };
const MOD = "export const value = 7;";
const hits: Record<string, number> = {};
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  (req) => {
    const path = new URL(req.url).pathname;
    hits[path] = (hits[path] ?? 0) + 1;
    switch (path) {
      case "/mod.js":
        return new Response(MOD, { headers: js });
      case "/redirect.js": // to another host name, so another permission
        return new Response(null, {
          status: 302,
          headers: { location: `http://localhost:${port}/target.js` },
        });
      case "/target.js":
        return new Response("export const value = 8;", { headers: js });
      case "/no_location.js":
        return new Response(MOD, { status: 302, headers: js });
      case "/not_modified.js":
        return new Response(null, { status: 304 });
      case "/partial.js":
        return new Response(MOD, { status: 206, headers: js });
      case "/error.js":
        return new Response(MOD, { status: 500, headers: js });
      default:
        return new Response("not found", { status: 404 });
    }
  },
);
const port = server.addr.port;
const host = `127.0.0.1:${port}`;
const base = `http://${host}`;

const dir = Deno.makeTempDirSync();
const cache = `${dir}/cache`;

async function run(allow: string, name: string, path: string) {
  Deno.writeTextFileSync(
    `${dir}/${name}.js`,
    `import { value } from "${base}${path}"; console.log("value", value);`,
  );
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--no-prompt", `--allow-import=${allow}`, `${name}.js`],
    cwd: dir,
    env: { DE_RUNTIME_DIR: cache },
  }).output();
  const decoder = new TextDecoder();
  return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
}
async function expectValue(path: string, value: number, allow = host) {
  const { code, output } = await run(allow, "main", path);
  assert(code === 0 && output.includes(`value ${value}`), `${path}: ${output}`);
  assert(!output.includes("PLANTED"), `${path}: served a planted body`);
}
async function expectFail(path: string, message: string, allow = host) {
  const { code, output } = await run(allow, "main", path);
  assert(code !== 0 && output.includes(message), `${path}: ${output}`);
}

async function sha256(text: string | Uint8Array) {
  const bytes =
    typeof text === "string" ? new TextEncoder().encode(text) : text;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
/** Every file under the cache directory, by name. */
function cacheFiles(at = cache): Map<string, string> {
  const files = new Map<string, string>();
  try {
    for (const entry of Deno.readDirSync(at)) {
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory) {
        cacheFiles(path).forEach((p, n) => files.set(n, p));
      } else files.set(entry.name, path);
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  return files;
}
/** The body and record paths of the entry of `url`, if both exist. */
async function entry(url: string) {
  const key = await sha256(url);
  const files = cacheFiles();
  return { key, body: files.get(key), record: files.get(`${key}.json`) };
}

// The key is the SHA-256 of the URL; the record describes the body.
await expectValue("/mod.js", 7);
const mod = await entry(`${base}/mod.js`);
assert(
  mod.body && mod.record,
  `no entry ${mod.key}: ${[...cacheFiles().keys()]}`,
);
assertEquals(Deno.readTextFileSync(mod.body), MOD, "cached body");
const record = JSON.parse(Deno.readTextFileSync(mod.record));
assertEquals(record.url, `${base}/mod.js`, "record url");
assertEquals(record.hops, [], "record hops");
assertEquals(record.contentType, "text/javascript", "record content type");
assertEquals(record.size, MOD.length, "record size");
assertEquals(record.sha256, await sha256(MOD), "record sha256");
assertEquals(hits["/mod.js"], 1, "downloads");
// A cache hit, also with a fragment (not part of the key).
await expectValue("/mod.js", 7);
await expectValue("/mod.js#frag", 7);
assertEquals(hits["/mod.js"], 1, "downloads after cache hits");

// A truncated body (a torn write) is not served: downloaded again.
Deno.writeTextFileSync(mod.body, MOD.slice(0, 10));
await expectValue("/mod.js", 7);
assertEquals(hits["/mod.js"], 2, "downloads after a truncated body");
assertEquals(Deno.readTextFileSync(mod.body), MOD, "rewritten body");

// A body without its record (a write interrupted before the record was
// committed), or with a record that does not fit, is not served either.
const planted = 'console.log("PLANTED"); export const value = 0;';
const plantedRecord = {
  ...record,
  size: planted.length,
  sha256: await sha256(planted),
};
const plants: [string, string | null][] = [
  ["no record", null],
  ["unparsable record", "{"],
  [
    "record of another URL",
    JSON.stringify({ ...plantedRecord, url: `${base}/x.js` }),
  ],
  [
    "file: redirect in the record",
    JSON.stringify({ ...plantedRecord, hops: ["file:///etc/hostname"] }),
  ],
  ["other record version", JSON.stringify({ ...plantedRecord, version: 99 })],
  ["record of the old body", JSON.stringify(record)],
];
for (const [what, plantedJson] of plants) {
  const before = hits["/mod.js"];
  Deno.writeTextFileSync(mod.body, planted);
  if (plantedJson === null) Deno.removeSync(mod.record);
  else Deno.writeTextFileSync(mod.record, plantedJson);
  await expectValue("/mod.js", 7);
  assertEquals(hits["/mod.js"], before + 1, `downloads after: ${what}`);
}
// The control: the same planted body with a fitting record is served.
Deno.writeTextFileSync(mod.body, planted);
Deno.writeTextFileSync(mod.record, JSON.stringify(plantedRecord));
const { output: plantedOutput } = await run(host, "main", "/mod.js");
assert(plantedOutput.includes("PLANTED"), `control: ${plantedOutput}`);

// Cached redirects are checked against the current permissions, and so are
// the redirects of a download that replaces a lost record.
const both = `${host},localhost:${port}`;
const denied = `Requires import access to "localhost:${port}"`;
await expectValue("/redirect.js", 8, both);
const redirect = await entry(`${base}/redirect.js`);
assert(redirect.body && redirect.record, "no entry for the redirect");
assertEquals(
  JSON.parse(Deno.readTextFileSync(redirect.record)).hops,
  [`http://localhost:${port}/target.js`],
  "record hops",
);
assertEquals(hits["/redirect.js"], 1, "redirect downloads");
await expectFail("/redirect.js", denied);
assertEquals(hits["/redirect.js"], 1, "redirect downloads (cached)");
Deno.removeSync(redirect.record);
await expectFail("/redirect.js", denied);
assertEquals(hits["/redirect.js"], 2, "redirect downloads (record deleted)");
await expectValue("/redirect.js", 8, both);
Deno.writeTextFileSync(redirect.record, "garbage");
await expectFail("/redirect.js", denied);
assertEquals(hits["/redirect.js"], 4, "redirect downloads (record corrupted)");

// Responses that are not a module body are errors, and are not cached.
for (const [path, message] of [
  ["/no_location.js", "has no Location header"],
  ["/not_modified.js", "unexpected 304 Not Modified response"],
  ["/partial.js", "unexpected 206 Partial Content response"],
  ["/error.js", "500 Internal Server Error"],
]) {
  await expectFail(path, message);
  const { body, record } = await entry(`${base}${path}`);
  assert(!body && !record, `${path} was cached`);
}

// Nothing is left behind by the writes.
const temps = [...cacheFiles().keys()].filter((name) => name.endsWith(".tmp"));
assertEquals(temps, [], "temporary files");

await server.shutdown();
Deno.removeSync(dir, { recursive: true });
console.log("ok");
