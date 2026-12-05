// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import {
  op_broadcast_deserialize,
  op_broadcast_free,
  op_broadcast_recv,
  op_broadcast_send,
  op_broadcast_serialize,
  op_broadcast_subscribe,
  op_broadcast_unsubscribe,
} from "ext:core/ops";
const {
  ArrayPrototypeIndexOf,
  ArrayPrototypePush,
  ArrayPrototypeSplice,
  ObjectPrototypeIsPrototypeOf,
  Symbol,
  SymbolFor,
  Uint8Array,
} = primordials;

import * as webidl from "ext:deno_webidl/00_webidl.js";
import { createFilteredInspectProxy } from "ext:deno_web/00_inspect_proxy.js";
import {
  defineEventHandler,
  EventTarget,
  setIsTrusted,
  setTarget,
} from "ext:deno_web/02_event.js";
import { defer } from "ext:deno_web/02_timers.js";
import { DOMException } from "ext:deno_web/01_dom_exception.js";

// A destructured primordial `Symbol` yields a plain `symbol`, which would make
// members named by it symbol index signatures; these keys are unique symbols.
declare const _nameSym: unique symbol;
const _name: typeof _nameSym = Symbol("[[name]]") as typeof _nameSym;
declare const _closedSym: unique symbol;
const _closed: typeof _closedSym = Symbol("[[closed]]") as typeof _closedSym;
declare const _refedSym: unique symbol;
const _refed: typeof _refedSym = Symbol("[[refed]]") as typeof _refedSym;
const customInspect = SymbolFor("Deno.privateCustomInspect");
declare const refBroadcastChannelSym: unique symbol;
const refBroadcastChannel: typeof refBroadcastChannelSym = Symbol(
  "refBroadcastChannel",
) as typeof refBroadcastChannelSym;

const channels: BroadcastChannel[] = [];
let rid: number | null = null;
let recvPromise: Promise<BroadcastMessage | null> | null = null;
let refedBroadcastChannelsCount = 0;

// `[name, data, sabId]`, as produced by `op_broadcast_recv`.
type BroadcastMessage = [string, Uint8Array, number];

async function recv() {
  while (channels.length > 0) {
    const promise = op_broadcast_recv(
      rid as number,
    ) as Promise<BroadcastMessage | null>;
    recvPromise = promise;
    if (refedBroadcastChannelsCount === 0) {
      core.unrefOpPromise(promise);
    }
    const message = await promise;
    recvPromise = null;

    if (message === null) {
      break;
    }

    const { 0: name, 1: data, 2: sabId } = message;
    dispatch(null, name, new Uint8Array(data), sabId);
    // The SharedArrayBuffer backing stores (if any) have been deserialized for
    // every local channel above; release the stash entry.
    if (sabId !== 0) op_broadcast_free(sabId);
  }

  core.close(rid as number);
  rid = null;
}

function dispatch(
  source: BroadcastChannel | null,
  name: string,
  data: Uint8Array,
  sabId: number,
) {
  for (let i = 0; i < channels.length; ++i) {
    const channel = channels[i]!;

    if (channel === source) continue; // Don't self-send.
    if (channel[_name] !== name) continue;
    if (channel[_closed]) continue;

    // Deserialize eagerly (synchronously) while the out-of-band
    // SharedArrayBuffer backing stores referenced by `sabId` are still
    // available; only the event dispatch is deferred. A single broadcast
    // message can be delivered to many receivers, so each gets its own
    // deserialized copy.
    // TODO(bnoordhuis) Cache immutables.
    const messageData = op_broadcast_deserialize(
      data,
      sabId,
      core.getCloneableDeserializers(),
    );

    const go = () => {
      if (channel[_closed]) return;
      const event = new MessageEvent("message", {
        data: messageData,
        origin: "http://127.0.0.1",
      });
      setIsTrusted(event, true);
      setTarget(event, channel);
      channel.dispatchEvent(event);
    };

    defer(go);
  }
}
class BroadcastChannel extends EventTarget {
  [_name]: string;
  declare [webidl.brand]: typeof webidl.brand;
  [_closed] = false;
  [_refed] = true;

  get name() {
    return this[_name];
  }

  constructor(name: string) {
    super();

    const prefix = "Failed to construct 'BroadcastChannel'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    this[_name] = webidl.converters["DOMString"](name, prefix, "Argument 1");

    this[webidl.brand] = webidl.brand;

    ArrayPrototypePush(channels, this);
    refedBroadcastChannelsCount++;

    if (rid === null) {
      // Create the rid immediately, otherwise there is a time window (and a
      // race condition) where messages can get lost, because recv() is async.
      rid = op_broadcast_subscribe();
      void recv();
    }
  }

  postMessage(message: unknown) {
    webidl.assertBranded(this, BroadcastChannelPrototype);

    const prefix = "Failed to execute 'postMessage' on 'BroadcastChannel'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    if (this[_closed]) {
      throw new DOMException("Already closed", "InvalidStateError");
    }

    if (typeof message === "function" || typeof message === "symbol") {
      throw new DOMException("Uncloneable value", "DataCloneError");
    }

    // Serialize the message, carrying any SharedArrayBuffer backing stores
    // out-of-band (referenced by `sabId`) so the message can be deserialized by
    // an arbitrary number of receivers. `sabId` is 0 when there are none.
    const { 0: data, 1: sabId } = op_broadcast_serialize(message, null) as [
      Uint8Array,
      number,
    ];

    // Send to other listeners in this VM.
    dispatch(this, this[_name], data, sabId);

    // Send to listeners in other VMs. This must happen before returning from
    // postMessage(), otherwise close() immediately after postMessage() can
    // cancel the deferred send before other workers observe the message.
    op_broadcast_send(rid as number, this[_name], data, sabId);

    // In-VM dispatch deserialized eagerly and op_broadcast_send moved a clone
    // of the backing stores into the cross-VM message, so the sender's stash
    // entry is no longer needed.
    if (sabId !== 0) op_broadcast_free(sabId);
  }

  [refBroadcastChannel](ref: boolean) {
    if (ref && !this[_refed] && !this[_closed]) {
      refedBroadcastChannelsCount++;
      if (refedBroadcastChannelsCount === 1 && recvPromise) {
        core.refOpPromise(recvPromise);
      }
      this[_refed] = true;
    } else if (!ref && this[_refed] && !this[_closed]) {
      refedBroadcastChannelsCount--;
      if (refedBroadcastChannelsCount === 0 && recvPromise) {
        core.unrefOpPromise(recvPromise);
      }
      this[_refed] = false;
    }
  }

  close() {
    webidl.assertBranded(this, BroadcastChannelPrototype);
    this[_closed] = true;

    const index = ArrayPrototypeIndexOf(channels, this);
    if (index === -1) return;

    if (this[_refed]) {
      refedBroadcastChannelsCount--;
      if (refedBroadcastChannelsCount === 0 && recvPromise) {
        core.unrefOpPromise(recvPromise);
      }
      this[_refed] = false;
    }

    ArrayPrototypeSplice(channels, index, 1);
    if (channels.length === 0 && rid !== null) {
      op_broadcast_unsubscribe(rid);
    }
  }

  [customInspect](
    inspect: (value: unknown, options: unknown) => string,
    inspectOptions: unknown,
  ) {
    return inspect(
      createFilteredInspectProxy({
        object: this,
        evaluate: ObjectPrototypeIsPrototypeOf(BroadcastChannelPrototype, this),
        keys: ["name", "onmessage", "onmessageerror"],
      }),
      inspectOptions,
    );
  }
}

defineEventHandler(BroadcastChannel.prototype, "message");
defineEventHandler(BroadcastChannel.prototype, "messageerror");
const BroadcastChannelPrototype = BroadcastChannel.prototype;

export { BroadcastChannel, refBroadcastChannel };
