import type { ConnResource, EndpointResource } from "ext:core/ops";

const kInternal = Symbol("internal");
const kRid = Symbol("rid");

/** A class the runtime mints: INTERNAL hides its constructor and `create`. */
export class Widget {
  /** The runtime's own factory. */
  static create(): Widget {
    return new Widget(true);
  }
  /** Public static: stays. */
  static supports(name: string): boolean {
    return name.length > 0;
  }
  #secret = 1;
  private hidden = 2;
  protected shared = 3;
  [kInternal] = 4;
  size = this.#secret + this.hidden + this.shared;

  constructor(_key: boolean) {}

  /** Resizes the widget. */
  resize(width: number, height?: number): void {
    this.size = width + (height ?? 0);
  }

  get label(): string {
    return "widget";
  }
}

/** Takes a handle of the Rust side: only the runtime can construct it. */
export class Conn {
  #resource: ConnResource;
  constructor(resource: ConnResource, readonly endpoint: Widget) {
    this.#resource = resource;
  }
  get open(): boolean {
    return this.#resource !== undefined;
  }
}

/** Throws "Illegal constructor": declared with a protected constructor. */
export class Sealed {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
  readonly kind: string = "sealed";
}

const illegalConstructorKey = Symbol("illegalConstructorKey");

/** Mentions the key identifier in its constructor but is public: only the "Illegal constructor" message hides one. */
export class Keyed {
  constructor(url: string, options?: { retries?: number }) {
    if ((url as unknown) === illegalConstructorKey) {
      return;
    }
    void options;
  }
}

/** The implementation signature has a parameter only the runtime passes: only the overload is API. */
export class Endpoint {
  #endpoint: EndpointResource | undefined;
  constructor(options?: { hostname?: string; port?: number });
  constructor(
    {
      hostname = "::",
      port = 0,
      [kRid]: rid,
    }: { hostname?: string; port?: number; [kRid]?: EndpointResource } = {},
  ) {
    this.#endpoint = rid;
    void hostname;
    void port;
  }
  get bound(): boolean {
    return this.#endpoint !== undefined;
  }
}

/** Reached only through a root: a named type the generator has to declare. */
export interface OpenOptions {
  read?: boolean;
  onDone?: () => void;
}

export function open(path: string | Uint8Array, options?: OpenOptions): Promise<Widget> {
  void path;
  void options;
  return Promise.resolve(new Widget(true));
}

export class Gadget extends Widget {
  constructor() {
    super(true);
  }
  readonly ready: boolean = true;
}

/** An interface `extends` clause: the base stays in the declaration. */
export interface ReadOptions extends OpenOptions {
  length?: number;
}

export function read(options?: ReadOptions): number {
  return options?.length ?? 0;
}

/** Generic: its type parameter is not a member. */
export class Box<T> {
  value: T;
  constructor(value: T) {
    this.value = value;
  }
}

/** Not reachable from any root: not declared. */
export class Unused {
  value = 1;
}

/** Stands for the runtime's defineEventHandler: the generator reads the call below and declares `onping` on Keyed. */
function defineEventHandler(_target: object, _name: string): void {}
defineEventHandler(Keyed.prototype, "ping");
