import {
  Box,
  Conn,
  Endpoint,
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
  Endpoint,
  open,
  read,
  Box,
  internal: Unused,
  exitCode: 0,
};

export { denoNs };
