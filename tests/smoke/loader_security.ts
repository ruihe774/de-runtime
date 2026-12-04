/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// Module loader security: import checks use the real importing module (not
// what its source map claims, and also for Wasm imports), import attributes
// decide how a module is loaded (`type: "json"` or `"css"` never runs code),
// import map errors are final, and the --allow-import defaults.
// Runs de-runtime children against a local server.
import { assert, assertEquals, toFileUrl } from "./assert.ts";

// A real path: the children resolve their main module against their working
// directory, which is the canonical one (macOS's `/var` is a symlink to
// `/private/var`), and errors name it.
const dir = Deno.realPathSync(Deno.makeTempDirSync());
const fileUrl = (name: string) => `${toFileUrl(dir)}/${name}`;

/** An inline source map that claims `file` as the module's only source. */
function fakeSourceMap(file: string): string {
  const map = { version: 3, sources: [file], names: [], mappings: "AAAA" };
  return `\n//# sourceMappingURL=data:application/json;base64,${btoa(
    JSON.stringify(map),
  )}`;
}

/** A Wasm module importing function `f` from `module`. */
function wasmImporting(module: string): Uint8Array {
  const leb = (n: number) => {
    const out = [];
    do {
      let byte = n & 0x7f;
      n >>>= 7;
      if (n) byte |= 0x80;
      out.push(byte);
    } while (n);
    return out;
  };
  const name = [...new TextEncoder().encode(module)];
  const imports = [1, ...leb(name.length), ...name, 1, 0x66, 0, 0];
  return new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0], // magic, version
    ...[1, 4, 1, 0x60, 0, 0], // type section: () -> ()
    ...[2, ...leb(imports.length), ...imports], // import section
  ]);
}

const RAN = "LOCAL MODULE RAN";
Deno.writeTextFileSync(
  `${dir}/local.js`,
  `console.log("${RAN}"); export function f() {}`,
);
Deno.writeTextFileSync(`${dir}/secret.json`, '{ "secret": "TOPSECRET" }');
Deno.writeTextFileSync(
  `${dir}/notjson.js`,
  `console.log("${RAN}"); export default 1;`,
);
Deno.writeTextFileSync(`${dir}/a.css`, "body { color: red }");

const js = { "content-type": "text/javascript" };
const server = Deno.serve(
  { hostname: "127.0.0.1", port: 0, onListen() {} },
  (req) => {
    switch (new URL(req.url).pathname) {
      case "/map_local.js": // claims to be a local file
        return new Response(
          `import "${fileUrl("local.js")}";` +
            fakeSourceMap(fileUrl("fake.ts")),
          { headers: js },
        );
      case "/evil.wasm":
        return new Response(wasmImporting(fileUrl("local.js")), {
          headers: { "content-type": "application/wasm" },
        });
      case "/wasm_main.js":
        return new Response(
          'import * as w from "./evil.wasm"; console.log(w);',
          {
            headers: js,
          },
        );
      case "/notjson.js":
        return new Response(`console.log("${RAN}"); export default 1;`, {
          headers: js,
        });
      case "/query.js":
        return new Response(
          'const host = new URL(import.meta.url).host;\nconsole.log((await Deno.permissions.query({ name: "import", host })).state);',
          { headers: js },
        );
      default:
        return new Response("not found", { status: 404 });
    }
  },
);
const host = `127.0.0.1:${server.addr.port}`;
const base = `http://${host}`;

async function run(
  ...args: string[]
): Promise<{ code: number; output: string }> {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--no-prompt", ...args],
    cwd: dir,
    stdin: "null",
  }).output();
  const decoder = new TextDecoder();
  return { code, output: decoder.decode(stdout) + decoder.decode(stderr) };
}
function write(name: string, code: string) {
  Deno.writeTextFileSync(`${dir}/${name}`, code);
  return name;
}
function expect(
  { code, output }: { code: number; output: string },
  want: { code: number; output: string; ran?: boolean },
) {
  assert(
    code === want.code && output.includes(want.output),
    `exit ${code} (want ${want.code}), output must contain ${JSON.stringify(
      want.output,
    )}:\n${output}`,
  );
  assertEquals(output.includes(RAN), want.ran ?? false, `ran: ${output}`);
}

// A data: or blob: module's imports need --allow-read, also when its source
// map claims it is a local file.
for (const kind of ["data", "blob"]) {
  for (const map of ["", fakeSourceMap(fileUrl("fake.ts"))]) {
    const code = `import t from "${fileUrl(
      "secret.json",
    )}" with { type: "json" }; export default t.secret;${map}`;
    const url =
      kind === "data"
        ? `"data:text/javascript," + ${JSON.stringify(encodeURIComponent(code))}`
        : `URL.createObjectURL(new Blob([${JSON.stringify(
            code,
          )}], { type: "text/javascript" }))`;
    const name = write(
      `${kind}_import.js`,
      `try { console.log((await import(${url})).default); }
       catch (e) { console.log(e.message); }`,
    );
    expect(await run(name), {
      code: 0,
      output: `Requires read access to "${dir}${
        Deno.build.os === "windows" ? "\\" : "/"
      }secret.json"`,
    });
    expect(await run("--allow-read", name), { code: 0, output: "TOPSECRET" });
  }
}

// A remote module may not import local ones, also when its source map claims
// it is a local file, and also through a Wasm module.
expect(await run(`--allow-import=${host}`, `${base}/map_local.js`), {
  code: 1,
  output: `Remote modules are not allowed to import local modules. Consider using a dynamic import instead.\n  Importing: ${fileUrl(
    "local.js",
  )}`,
});
expect(await run(`--allow-import=${host}`, `${base}/wasm_main.js`), {
  code: 1,
  output: `Remote modules are not allowed to import local modules. Consider using a dynamic import instead.\n  Importing: ${fileUrl(
    "local.js",
  )}`,
});

// `with { type: "json" }` on something else fails and runs nothing.
const expectedJson = (specifier: string) =>
  `Expected a Json module, but identified a JavaScript module.\n  Specifier: ${specifier}`;
expect(
  await run(
    write(
      "json_static.js",
      'import x from "./notjson.js" with { type: "json" };\nconsole.log(x);',
    ),
  ),
  {
    code: 1,
    output: `${expectedJson(fileUrl("notjson.js"))}\n    at ${fileUrl(
      "json_static.js",
    )}:1:15`,
  },
);
for (const target of ["./notjson.js", `${base}/notjson.js`]) {
  const name = write(
    "json_dynamic.js",
    `await import(${JSON.stringify(
      target,
    )}, { with: { type: "json" } }).catch((e) => console.log(e.name, e.message));`,
  );
  const specifier = target.startsWith("./") ? fileUrl("notjson.js") : target;
  expect(await run(`--allow-import=${host}`, name), {
    code: 0,
    output: `TypeError ${expectedJson(specifier)}`,
  });
}

// `with { type: "css" }` makes a CSSStyleSheet of any file, it runs nothing.
const css = write(
  "css.js",
  `for (const f of ["./a.css", "./notjson.js"]) {
     const { default: sheet } = await import(f, { with: { type: "css" } });
     console.log(f, sheet.constructor.name, sheet.cssRules.length);
   }`,
);
expect(await run("--unstable-raw-imports", "--allow-read", css), {
  code: 0,
  output: "./a.css CSSStyleSheet 1\n./notjson.js CSSStyleSheet",
});

// Import map errors are final: a `null` entry blocks the import.
write("blocked.js", `console.log("${RAN}");`);
write(
  "map.json",
  JSON.stringify({ imports: { "./blocked.js": null, "blocked/": null } }),
);
expect(
  await run(
    "--import-map=map.json",
    write("null.js", 'import "./blocked.js";'),
  ),
  {
    code: 1,
    output: `Blocked by null entry for ""${fileUrl("blocked.js")}""\n    at ${fileUrl(
      "null.js",
    )}:1:8`,
  },
);
expect(
  await run(
    "--import-map=map.json",
    write("null_prefix.js", 'import "blocked/x.js";'),
  ),
  {
    code: 1,
    output: 'Blocked by null entry for ""blocked/""',
  },
);
expect(
  await run(
    "--import-map=map.json",
    write(
      "null_dynamic.js",
      'await import("./blocked.js").catch((e) => console.log(e.name, e.message));',
    ),
  ),
  {
    code: 0,
    output: `TypeError Blocked by null entry for ""${fileUrl("blocked.js")}""`,
  },
);

// --allow-import: upstream's default hosts plus a remote main module's host,
// and an explicit list as it is.
const query = write(
  "query.js",
  `for (const host of ["raw.esm.sh:443", "esm.sh:443", "example.com:443"])
     console.log(host, (await Deno.permissions.query({ name: "import", host })).state);`,
);
expect(await run(query), {
  code: 0,
  output: "raw.esm.sh:443 granted\nesm.sh:443 granted\nexample.com:443 prompt",
});
expect(await run("--allow-import=example.com", query), {
  code: 0,
  output: "raw.esm.sh:443 prompt\nesm.sh:443 prompt\nexample.com:443 granted",
});
expect(await run(`${base}/query.js`), { code: 0, output: "granted" });
expect(await run("--allow-import=example.com", `${base}/query.js`), {
  code: 1,
  output: `Requires import access to "${host}"`,
});

await server.shutdown();
Deno.removeSync(dir, { recursive: true });
console.log("ok");
