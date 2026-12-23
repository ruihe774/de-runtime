/* eslint-disable no-console -- smoke test: stdout is the output the runner checks */
// TC39 (2023-11) decorators and auto-accessors beyond `decorators.ts`: every
// element kind, private and static elements, initializers, metadata, class
// replacement, `super`, evaluation order and errors.
import { assert, assertEquals as equal } from "./assert.ts";

function throws(fn: () => unknown, message: string) {
  try {
    fn();
  } catch (e) {
    assert(e instanceof TypeError && e.message.includes(message), String(e));
    return;
  }
  throw new Error("expected a TypeError");
}

const log: string[] = [];

function trace(label: string) {
  log.push("evaluate " + label);
  return (_value: unknown, context: DecoratorContext) => {
    log.push(`apply ${label} ${context.kind} ${String(context.name)}`);
  };
}

// Methods, getters, setters and fields: replacement and `addInitializer`.
function double<This>(
  value: (this: This) => number,
  _context: ClassMethodDecoratorContext<This> | ClassGetterDecoratorContext,
) {
  return function (this: This) {
    return value.call(this) * 2;
  };
}
function negate<This>(
  value: (this: This, v: number) => void,
  _context: ClassSetterDecoratorContext<This, number>,
) {
  return function (this: This, v: number) {
    value.call(this, -v);
  };
}
function plusOne(_value: undefined, _context: ClassFieldDecoratorContext) {
  return (initial: number) => initial + 1;
}
function bound<This>(
  value: (this: This) => unknown,
  context: ClassMethodDecoratorContext<This>,
) {
  context.addInitializer(function () {
    const self = this as Record<PropertyKey, unknown>;
    self[context.name] = value.bind(this);
  });
}

class Elements {
  @plusOne field = 1;
  @plusOne static shared = 10;
  stored = 0;
  name = "elements";

  @double method() {
    return 21;
  }
  @double static twice() {
    return 4;
  }
  @double get value() {
    return this.stored;
  }
  @negate set value(v: number) {
    this.stored = v;
  }
  @bound who() {
    return this.name;
  }
}
const elements = new Elements();
equal(elements.field, 2);
equal(Elements.shared, 11);
equal(elements.method(), 42);
equal(Elements.twice(), 8);
elements.value = 5;
equal(elements.stored, -5);
equal(elements.value, -10);
const { who } = elements;
equal(who(), "elements");

// Auto-accessors, decorated or not.
function clamp(
  target: ClassAccessorDecoratorTarget<unknown, number>,
  _context: ClassAccessorDecoratorContext<unknown, number>,
): ClassAccessorDecoratorResult<unknown, number> {
  return {
    set(v) {
      target.set.call(this, Math.min(v, 100));
    },
    init: (v) => v + 1,
  };
}
class Accessors {
  accessor plain = 1;
  static accessor count = 2;
  accessor #secret = 3;
  @clamp accessor level = 1;
  secret() {
    return this.#secret++;
  }
}
const accessors = new Accessors();
accessors.plain += 1;
equal(accessors.plain, 2);
equal(Accessors.count, 2);
equal([accessors.secret(), accessors.secret()], [3, 4]);
equal(accessors.level, 2);
accessors.level = 1000;
equal(accessors.level, 100);
equal(
  typeof Object.getOwnPropertyDescriptor(Accessors.prototype, "plain")?.get,
  "function",
);

// Private elements and `context.access`.
const access: Record<string, (target: never) => unknown> = {};
function expose(_value: unknown, context: ClassMemberDecoratorContext) {
  const get = (context.access as { get: (target: never) => unknown }).get;
  access[String(context.name)] = get;
}
class Private {
  @expose #field = "f";
  @expose #method() {
    return this.#field;
  }
  call() {
    return this.#method();
  }
}
const hidden = new Private() as never;
equal((hidden as Private).call(), "f");
equal(access["#field"](hidden), "f");
equal((access["#method"](hidden) as () => string).call(hidden), "f");
throws(() => access["#field"]({} as never), "Private element");

// Class replacement, `super`, and metadata inherited through `extends`.
function meta(key: string) {
  return (_value: unknown, context: DecoratorContext) => {
    context.metadata![key] = String(context.name);
  };
}
function sealed<T extends new () => Base>(
  value: T,
  _context: ClassDecoratorContext<T>,
): T {
  return class extends value {
    sealed = true;
  };
}
class Base {
  @meta("base") hello() {
    return "base";
  }
}
@sealed
@meta("class")
class Derived extends Base {
  static self = Derived;
  @meta("derived") override hello() {
    return "derived " + super.hello();
  }
}
const derived = new Derived() as Derived & { sealed: boolean };
equal(derived.sealed, true);
equal(derived.hello(), "derived base");
equal(Derived.self, Derived);
// The replacement is an anonymous class.
equal(Derived.name, "");
const metadata = (Derived as unknown as { [Symbol.metadata]: object })[
  Symbol.metadata
] as Record<string, string>;
equal(
  [metadata.base, metadata.derived, metadata.class],
  ["hello", "hello", "Derived"],
);

// Decorator expressions are evaluated top to bottom, applied bottom up, and
// the class decorators last.
log.length = 0;
@trace("c1")
@trace("c2")
class Ordered {
  @trace("m1") @trace("m2") m() {}
  @trace("s") static s() {}
}
new Ordered();
equal(log, [
  "evaluate c1",
  "evaluate c2",
  "evaluate m1",
  "evaluate m2",
  "evaluate s",
  "apply s method s",
  "apply m2 method m",
  "apply m1 method m",
  "apply c2 class Ordered",
  "apply c1 class Ordered",
]);

// Errors of the decorators proposal.
throws(() => {
  const notAFunction = 1 as unknown as (v: unknown, c: unknown) => void;
  @notAFunction
  class A {}
  return A;
}, "A decorator must be a function");
throws(() => {
  const bad = () => 1 as unknown as void;
  class A {
    @bad m() {}
  }
  return A;
}, "must return a function or undefined");

console.log("ok decorators");
