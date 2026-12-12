// Static remote import relative to this remote worker module.
import { msg } from "./mod.js";
self.postMessage("ok: " + msg);
self.close();
