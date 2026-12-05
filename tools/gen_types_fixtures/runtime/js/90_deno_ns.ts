import { Conn, Endpoint, open, Sealed, Unused, Widget } from "ext:fx/widget.js";

const denoNs = {
  Widget,
  Conn,
  Sealed,
  Endpoint,
  open,
  internal: Unused,
  exitCode: 0,
};

export { denoNs };
