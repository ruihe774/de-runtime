// Original testcase from denoland/deno#30167.
const url = new URL("http://localhost/");
const desc = Object.getOwnPropertyDescriptor(URL.prototype, "protocol");

try {
  desc.set.call(url);
  console.log("protocol noarg: NO THROW");
} catch (e) {
  console.log("protocol noarg: THREW", e.constructor.name + ": " + e.message);
}

try {
  desc.set.call(url, undefined);
  console.log("protocol undefined: NO THROW, protocol=" + url.protocol);
} catch (e) {
  console.log("protocol undefined: THREW", e.constructor.name + ": " + e.message);
}

// Same generated-setter pattern on another URL attribute.
const hdesc = Object.getOwnPropertyDescriptor(URL.prototype, "href");
try {
  hdesc.set.call(url);
  console.log("href noarg: NO THROW");
} catch (e) {
  console.log("href noarg: THREW", e.constructor.name + ": " + e.message);
}
