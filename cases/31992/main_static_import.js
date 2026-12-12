// Issue 31992 scenario 1: a static remote import from the main thread, with
// --deny-import for that host, must be denied.
import { msg } from "http://127.0.0.1:18931/mod.js";
console.log("main imported:", msg);
