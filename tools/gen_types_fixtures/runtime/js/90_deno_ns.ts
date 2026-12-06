import {
  Box,
  Conn,
  Endpoint,
  Keyed,
  open,
  read,
  Sealed,
  Unused,
  Widget,
} from "ext:fx/widget.js";

const denoNs = {
  Widget,
  Conn,
  Sealed,
  Keyed,
  Endpoint,
  open,
  read,
  Box,
  internal: Unused,
  exitCode: 0,
};

export { denoNs };
