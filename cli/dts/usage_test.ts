// Copyright 2018-2026 the Deno authors. MIT license.

/* eslint-disable no-console, no-unused-expressions -- the file is only type checked, never run */

// Type-level test of `lib.de-runtime.d.ts` (what `de-runtime types` prints): the checks are the compile errors
// `tools/typecheck.js` reports for this file (`@ts-expect-error` lines must stay errors).

// The `Deno` namespace: functions, classes, errors, and the types they use.
const text: Promise<unknown> = Deno.readTextFile("a.txt");
const info: Promise<Deno.FileInfo> = Deno.stat(new URL("file:///a"));
const file: Promise<Deno.FsFile> = Deno.open("a.txt", { read: true });
const cwd: unknown = Deno.cwd();
const exitCode: number = Deno.exitCode ?? 0;
Deno.exitCode = 1;
Deno.env.set("A", "b");
Deno.exit(0);
const notFound: Deno.errors.NotFound = new Deno.errors.NotFound("x");
const isNotFound = (e: unknown) => e instanceof Deno.errors.NotFound;
const listener: Deno.Listener = Deno.listen({ port: 8000 });
const command = new Deno.Command("echo", { args: ["x"] });
const permission: Promise<Deno.PermissionStatus> = Deno.permissions.query({
  name: "read",
});
const server = Deno.serve({ port: 8000 }, () => new Response("hi"));
const finished: Promise<unknown> = server.finished;
Deno.test("name", () => {});
Deno.test.ignore("name", () => {});
const version: string = Deno.version.deno;
const args: unknown = Deno.args;
const symbols: object = Deno.x.symbols;

// @ts-expect-error a path is a string or a URL
Deno.readTextFile(1);
// @ts-expect-error no such member
Deno.noSuchFunction();
// @ts-expect-error read-only
Deno.version = {};
// @ts-expect-error not constructible by the user
new Deno.errors.NotFound.prototype.constructor.x();

// Web globals.
const response = new Response("x", { status: 200 });
const status: number = response.status;
const headers = new Headers({ a: "b" });
const has: boolean = headers.has("a");
const url = new URL("http://localhost/x?y=1");
const search: string = url.searchParams.get("y") ?? "";
const controller = new AbortController();
const aborted: boolean = controller.signal.aborted;
const stream = new ReadableStream<Uint8Array>();
const reader = stream.getReader();
const timer: number = setTimeout(() => {}, 1);
clearTimeout(timer);
const encoded: Uint8Array = new TextEncoder().encode("x");
const target = new EventTarget();
target.addEventListener("x", (event: Event) => event.type);
addEventListener("load", (event: Event) => event.type);
const message = new MessageChannel();
const decoded: string = atob(btoa("x"));
queueMicrotask(() => {});
structuredClone({ a: 1 });
console.log("x");
const now: number = performance.now();
const blob = new Blob(["x"]);
const formData = new FormData();
const socket = new WebSocket("ws://localhost");

// @ts-expect-error not a global
noSuchGlobal;
// @ts-expect-error the status is a number
const wrong: string = new Response("x").status;

export {
  aborted,
  args,
  blob,
  command,
  cwd,
  decoded,
  encoded,
  exitCode,
  file,
  finished,
  formData,
  has,
  info,
  isNotFound,
  listener,
  message,
  notFound,
  now,
  permission,
  reader,
  search,
  socket,
  status,
  symbols,
  text,
  version,
  wrong,
};
