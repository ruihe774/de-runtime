// Issue 35846 adaptation: the fork has no deno.json discovery, no node_modules
// and no npm:/jsr: specifiers. It does retain explicit --import-map resolution.
// This checks the retained surface: a bare specifier resolved through a local
// import map, then an npm: target (the mechanism the original report used),
// which the fork intentionally rejects.
import { value } from "dep";
console.log("retained import map resolution ok:", value);
