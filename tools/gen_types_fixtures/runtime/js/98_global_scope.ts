import { Gadget } from "ext:fx/widget.js";

function gadgetFactory(name: string): Gadget {
  void name;
  return new Gadget();
}

const windowOrWorkerGlobalScope = {
  Gadget,
  gadgetFactory,
};

export { windowOrWorkerGlobalScope };
