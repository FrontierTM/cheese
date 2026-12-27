/**
 * Hidden globals used to hand primitives between the host and a script's VM
 * context. Host-side keys are defined as non-enumerable properties; the
 * bridge and config globals are deleted once the runtime bootstraps.
 */
export const SCRIPT_HOST_KEYS = {
  bridge: "__cheeseHostBridge",
  config: "__cheeseRuntimeConfig",
  inbox: "__cheeseInbox",
  timerId: "__cheeseTimerId",
  timerSession: "__cheeseTimerSession",
  deliver: "__cheeseDeliver",
  runTimer: "__cheeseRunTimer",
} as const;

/**
 * Source executed once per script context before the user's code. It closes
 * over a single JSON-string host bridge, builds the VM-realm `cheese`,
 * `console`, and timer APIs, then removes the bridge globals so user code
 * only sees frozen API objects and VM-native functions.
 */
export const SCRIPT_RUNTIME_SOURCE = `
(function bootstrapCheeseRuntime(hostBridge, configJson) {
  "use strict";
  const config = JSON.parse(configJson);
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const BigIntCtor = BigInt;
  const Uint8ArrayCtor = Uint8Array;
  const defineProperty = Object.defineProperty;
  const freeze = Object.freeze;
  const isArray = Array.isArray;
  const hasOwn = Object.prototype.hasOwnProperty;
  const ErrorCtor = Error;
  const TypeErrorCtor = TypeError;
  const PromiseCtor = Promise;

  function reviveValue(_key, value) {
    if (value && typeof value === "object" && !isArray(value) && hasOwn.call(value, "$cheese")) {
      if (value.$cheese === "bigint" && typeof value.v === "string") {
        return BigIntCtor(value.v);
      }
      if (value.$cheese === "bytes" && typeof value.v === "string") {
        const hex = value.v;
        const bytes = new Uint8ArrayCtor(Math.floor(hex.length / 2));
        for (let index = 0; index < bytes.length; index += 1) {
          bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
        }
        return bytes;
      }
    }
    return value;
  }

  function tagValue(_key, value) {
    if (typeof value === "bigint") {
      return { $cheese: "bigint", v: value.toString() };
    }
    if (value instanceof Uint8ArrayCtor) {
      let hex = "";
      for (let index = 0; index < value.length; index += 1) {
        hex += value[index].toString(16).padStart(2, "0");
      }
      return { $cheese: "bytes", v: hex };
    }
    return value;
  }

  function decode(json) {
    return parse(json, reviveValue);
  }

  function encode(value) {
    return stringify(value, tagValue);
  }

  function call(method, params) {
    const responseJson = hostBridge(
      encode({ method: method, params: params === undefined ? null : params })
    );
    const response = decode(responseJson);
    if (!response || response.ok !== true) {
      throw new ErrorCtor(
        response && response.error ? String(response.error) : "Cheese host call failed: " + method
      );
    }
    return response.value;
  }

  function hexPreview(bytes) {
    const limit = Math.min(bytes.length, 32);
    let hex = "";
    for (let index = 0; index < limit; index += 1) {
      hex += bytes[index].toString(16).padStart(2, "0");
    }
    return "0x" + hex + (bytes.length > limit ? "... (" + bytes.length + " bytes)" : "");
  }

  function formatText(value) {
    if (typeof value === "string") return value;
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "bigint") return value.toString() + "n";
    if (typeof value === "symbol") return value.toString();
    if (typeof value === "function") {
      return "[Function " + (value.name || "anonymous") + "]";
    }
    if (value instanceof Uint8ArrayCtor) return hexPreview(value);
    if (typeof value === "object") {
      if (typeof value.message === "string" && typeof value.name === "string" && value.stack) {
        return value.name + ": " + value.message;
      }
      try {
        const json = stringify(value, function (_key, nested) {
          if (typeof nested === "bigint") return nested.toString() + "n";
          if (nested instanceof Uint8ArrayCtor) return hexPreview(nested);
          return nested;
        });
        if (json !== undefined) return json;
      } catch (_error) {
        // Circular or otherwise unserializable values fall back to String().
      }
    }
    try {
      return String(value);
    } catch (_error) {
      return "[unprintable]";
    }
  }

  function logAt(level, args) {
    const parts = [];
    for (let index = 0; index < args.length; index += 1) {
      parts.push(formatText(args[index]));
    }
    call("log", { level: level, message: parts.join(" ") });
  }

  const consoleObject = freeze({
    log: function () { logAt("log", arguments); },
    info: function () { logAt("info", arguments); },
    warn: function () { logAt("warn", arguments); },
    error: function () { logAt("error", arguments); },
    debug: function () { logAt("debug", arguments); },
  });

  function reportError(error) {
    if (error && typeof error === "object" && typeof error.message === "string") {
      try {
        call("runtimeError", {
          message: (error.name ? error.name + ": " : "") + error.message,
        });
        return;
      } catch (_ignored) {
        // Fall through to the formatted string path.
      }
    }
    try {
      call("runtimeError", { message: formatText(error) });
    } catch (_ignored) {
      // Reporting must never throw back into user code.
    }
  }

  const listeners = [];
  const allowedEvents = config.events;
  let currentSessionId = null;

  function matches(listenerEvent, eventName) {
    if (listenerEvent === eventName) return true;
    return (
      listenerEvent === "packet" &&
      (eventName === "packet.incoming" || eventName === "packet.outgoing")
    );
  }

  function handleReturnValue(result, packetState) {
    if (result && typeof result.then === "function") {
      result.then(undefined, function (error) {
        reportError(error);
      });
      return;
    }
    if (result === false && packetState) packetState.dropped = true;
  }

  function runHandlers(eventName, event, packetState) {
    let handled = 0;
    const snapshot = listeners.slice();
    for (let index = 0; index < snapshot.length; index += 1) {
      if (packetState && packetState.dropped) break;
      const listener = snapshot[index];
      if (!matches(listener.event, eventName)) continue;
      handled += 1;
      try {
        const result = listener.handler(event);
        handleReturnValue(result, packetState);
      } catch (error) {
        reportError(error);
      }
    }
    return handled;
  }

  const API_NOTES = "cheese.on(event, handler): event must be one of " + allowedEvents.join(", ");

  const cheese = freeze({
    on: function (event, handler) {
      if (allowedEvents.indexOf(event) === -1) {
        throw new ErrorCtor("Unknown event '" + String(event) + "'. " + API_NOTES);
      }
      if (typeof handler !== "function") {
        throw new TypeErrorCtor("cheese.on(event, handler) needs a handler function.");
      }
      if (listeners.length >= config.maxHandlers) {
        throw new ErrorCtor("Handler limit of " + config.maxHandlers + " reached.");
      }
      const listener = { event: event, handler: handler };
      listeners.push(listener);
      let active = true;
      return function unsubscribe() {
        if (!active) return;
        active = false;
        const index = listeners.indexOf(listener);
        if (index !== -1) listeners.splice(index, 1);
      };
    },
    sendToServer: function (name, data, options) {
      return sendPacket("outgoing", name, data, options);
    },
    sendToClient: function (name, data, options) {
      return sendPacket("incoming", name, data, options);
    },
    sessions: function () {
      return call("sessions", null);
    },
    proxyState: function () {
      return call("proxyState", null);
    },
  });

  function sendPacket(direction, name, data, options) {
    if (typeof name !== "string" || !name) {
      throw new TypeErrorCtor("Packet name must be a non-empty string.");
    }
    if (data !== undefined && data !== null && (typeof data !== "object" || isArray(data))) {
      throw new TypeErrorCtor("Packet data must be an object.");
    }
    const opts = options && typeof options === "object" ? options : {};
    const sessionId = opts.sessionId === undefined ? currentSessionId : opts.sessionId;
    return call("sendPacket", {
      direction: direction,
      name: name,
      data: data === undefined || data === null ? {} : data,
      sessionId: sessionId === undefined ? null : sessionId,
      state: opts.state === undefined ? null : opts.state,
    });
  }

  const timers = new Map();
  let nextTimerId = 1;

  function scheduleTimer(handler, delay, args, repeating) {
    if (typeof handler !== "function") {
      throw new TypeErrorCtor("Timer callback must be a function.");
    }
    const id = nextTimerId;
    nextTimerId += 1;
    const numericDelay = Number(delay);
    const delayMs = Number.isFinite(numericDelay) ? Math.max(0, Math.floor(numericDelay)) : 0;
    call("timerSet", { id: id, delayMs: delayMs, repeating: repeating });
    timers.set(id, { handler: handler, args: args, repeating: repeating });
    return id;
  }

  function clearTimer(id) {
    if (!timers.has(id)) return;
    timers.delete(id);
    try {
      call("timerClear", { id: id });
    } catch (_ignored) {
      // Clearing during teardown is best-effort.
    }
  }

  function runTimer(id, sessionValue) {
    const timer = timers.get(id);
    if (!timer) return;
    if (!timer.repeating) timers.delete(id);
    currentSessionId = typeof sessionValue === "number" ? sessionValue : null;
    try {
      const result = timer.handler.apply(undefined, timer.args);
      if (result && typeof result.then === "function") {
        result.then(undefined, function (error) {
          reportError(error);
        });
      }
    } catch (error) {
      reportError(error);
    } finally {
      currentSessionId = null;
    }
  }

  function createPacketEvent(eventName, packet) {
    const packetState = { data: packet.data, dropped: false, modified: false };
    const event = {
      type: eventName,
      direction: packet.direction,
      sessionId: packet.sessionId,
      version: packet.version,
      state: packet.state,
      name: packet.name,
      packetId: packet.packetId,
      length: packet.length,
      timestamp: packet.timestamp,
      get data() {
        return packetState.data;
      },
      set data(next) {
        packetState.data = next;
        packetState.modified = true;
      },
      get rawHex() {
        return call("packetRawHex", null);
      },
      drop: function () {
        packetState.dropped = true;
      },
      modify: function () {
        packetState.modified = true;
      },
      setData: function (next) {
        packetState.data = next;
        packetState.modified = true;
      },
    };
    return { event: event, packetState: packetState };
  }

  function deliver(payloadJson) {
    const payload = decode(payloadJson);
    const eventName = payload.event;
    if (
      eventName === "packet.incoming" ||
      eventName === "packet.outgoing" ||
      eventName === "packet"
    ) {
      const packet = payload.packet;
      const built = createPacketEvent(eventName, packet);
      const packetState = built.packetState;
      currentSessionId = packet.sessionId;
      let handled = 0;
      try {
        handled = runHandlers(eventName, built.event, packetState);
      } finally {
        currentSessionId = null;
      }
      const modified = !packetState.dropped && packetState.modified;
      return encode({
        dropped: packetState.dropped,
        modified: modified,
        handled: handled,
        data: modified ? packetState.data : null,
      });
    }

    const session = payload.session || {};
    const sessionId = typeof session.sessionId === "number" ? session.sessionId : null;
    const event =
      eventName === "session.start"
        ? freeze({
            type: eventName,
            sessionId: sessionId,
            version: session.version,
            targetHost: session.targetHost,
            targetPort: session.targetPort,
            timestamp: session.timestamp,
          })
        : freeze({
            type: eventName,
            sessionId: sessionId,
            version: session.version,
            timestamp: session.timestamp,
            durationMs: session.durationMs,
          });
    currentSessionId = sessionId;
    let handled = 0;
    try {
      handled = runHandlers(eventName, event, null);
    } finally {
      currentSessionId = null;
    }
    return encode({ dropped: false, modified: false, handled: handled, data: null });
  }

  defineProperty(globalThis, "console", {
    value: consoleObject,
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "cheese", {
    value: cheese,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  defineProperty(globalThis, "setTimeout", {
    value: function (handler, delay) {
      return scheduleTimer(
        handler,
        delay,
        Array.prototype.slice.call(arguments, 2),
        false
      );
    },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "clearTimeout", {
    value: function (id) { clearTimer(id); },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "setInterval", {
    value: function (handler, delay) {
      return scheduleTimer(
        handler,
        delay,
        Array.prototype.slice.call(arguments, 2),
        true
      );
    },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "clearInterval", {
    value: function (id) { clearTimer(id); },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "global", {
    value: globalThis,
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "setImmediate", {
    value: function (handler) {
      return scheduleTimer(
        handler,
        0,
        Array.prototype.slice.call(arguments, 1),
        false
      );
    },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "clearImmediate", {
    value: function (id) { clearTimer(id); },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, "queueMicrotask", {
    value: function (handler) {
      if (typeof handler !== "function") {
        throw new TypeErrorCtor("queueMicrotask needs a callback function.");
      }
      PromiseCtor.resolve().then(function () {
        try {
          handler();
        } catch (error) {
          reportError(error);
        }
      });
    },
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, config.deliverKey, {
    value: deliver,
    writable: false,
    enumerable: false,
    configurable: false,
  });
  defineProperty(globalThis, config.runTimerKey, {
    value: runTimer,
    writable: false,
    enumerable: false,
    configurable: false,
  });

  try {
    delete globalThis[config.bridgeKey];
    delete globalThis[config.configKey];
  } catch (_ignored) {
    // Configurable globals are deleted normally; Bootstrap failure is handled by the host.
  }
})(globalThis["__cheeseHostBridge"], globalThis["__cheeseRuntimeConfig"]);
`;
