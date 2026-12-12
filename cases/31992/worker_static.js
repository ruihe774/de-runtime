// Static (statically analyzable) import of a remote module from a worker
// whose own permissions are "none".
import { msg } from "http://127.0.0.1:18931/mod.js";
self.postMessage("ok: " + msg);
self.close();
