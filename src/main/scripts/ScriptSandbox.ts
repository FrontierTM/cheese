import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import vm from "node:vm";
import type { PacketDirection, ProtocolState, ProxyState } from "@shared/contracts/models";
import {
  MAX_SCRIPT_EXECUTION_MS,
  MAX_SCRIPT_HANDLERS,
  MAX_SCRIPT_LOAD_MS,
  MAX_SCRIPT_LOG_CALLS_PER_EVENT,
  MAX_SCRIPT_LOG_MESSAGE_LENGTH,
  MAX_SCRIPT_SENDS_PER_EVENT,
  MAX_SCRIPT_TIMERS,
  SCRIPT_EVENT_NAMES,
  type ScriptLogLevel,
  type ScriptSendPacketRequest,
  type ScriptSendPacketResult,
  type ScriptSessionEndEvent,
  type ScriptSessionStartEvent,
  type ScriptSessionSummary,
} from "@shared/scripts";
import { isRecord } from "@shared/validation/guards";
import { decodeScriptValue, encodeScriptValue } from "./scriptCodec";
import { SCRIPT_HOST_KEYS, SCRIPT_RUNTIME_SOURCE } from "./scriptRuntimeSource";

const LOG_LEVELS: readonly ScriptLogLevel[] = ["log", "info", "warn", "error", "debug"];
const PROTOCOL_STATES: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];
const MAX_BRIDGE_ERROR_LENGTH = 500;
const MAX_RUNTIME_MESSAGE_LENGTH = 600;

/** Host globals copied into each script context (in addition to require/module/process). */
const NODE_GLOBALS = [
  "process",
  "Buffer",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "AbortSignal",
  "Event",
  "EventTarget",
  "CustomEvent",
  "MessageChannel",
  "MessagePort",
  "structuredClone",
  "atob",
  "btoa",
  "fetch",
  "Headers",
  "Request",
  "Response",
  "FormData",
  "Blob",
  "File",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "CompressionStream",
  "DecompressionStream",
  "crypto",
  "performance",
  "navigator",
  "WebSocket",
  "BroadcastChannel",
  "DOMException",
] as const;

const packageRequire = createRequire(import.meta.url);

function moduleNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND";
}

/**
 * Give one script a Node.js CommonJS environment. Relative requires resolve
 * from the app-data scripts folder; bare package names fall back to Cheese's
 * own dependency tree.
 */
function installNodeEnvironment(
  sandbox: Record<string, unknown>,
  scriptId: string,
  scriptsDir: string,
): void {
  const filename = join(scriptsDir, `${scriptId}.js`);
  const directory = dirname(filename);
  mkdirSync(directory, { recursive: true });
  const localRequire = createRequire(filename);

  type ScriptRequire = ReturnType<ReturnType<typeof createRequire>>;

  const scriptRequire = ((id: string) => {
    try {
      return localRequire(id);
    } catch (error) {
      if (id.startsWith(".") || isAbsolute(id) || !moduleNotFound(error)) throw error;
      return packageRequire(id);
    }
  }) as ScriptRequire;

  scriptRequire.resolve = ((id: string, options?: { paths?: string[] }) => {
    try {
      return localRequire.resolve(id, options);
    } catch (error) {
      if (id.startsWith(".") || isAbsolute(id) || !moduleNotFound(error)) throw error;
      return packageRequire.resolve(id, options);
    }
  }) as ScriptRequire["resolve"];
  scriptRequire.cache = localRequire.cache;
  scriptRequire.extensions = localRequire.extensions;
  scriptRequire.main = localRequire.main;

  const moduleRecord = {
    id: scriptId,
    filename,
    path: directory,
    exports: {},
    require: scriptRequire,
    loaded: false,
    children: [],
    paths: [],
  };
  const entries: Record<string, unknown> = {
    require: scriptRequire,
    module: moduleRecord,
    exports: moduleRecord.exports,
    __filename: filename,
    __dirname: directory,
  };
  for (const name of NODE_GLOBALS) {
    let value: unknown;
    try {
      value = (globalThis as Record<string, unknown>)[name];
    } catch {
      value = undefined;
    }
    if (value !== undefined) entries[name] = value;
  }
  for (const [name, value] of Object.entries(entries)) {
    Object.defineProperty(sandbox, name, {
      value,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
}

export interface ScriptPacketDeliveryInput {
  sessionId: number;
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  packetId: number;
  data: unknown;
  raw: Buffer;
  timestamp: number;
}

export interface ScriptSandboxCallbacks {
  onLog(level: ScriptLogLevel, message: string): void;
  onRuntimeError(message: string): void;
  sendPacket(action: ScriptSendPacketRequest): ScriptSendPacketResult;
  listSessions(): ScriptSessionSummary[];
  getProxyState(): ProxyState;
}

export interface ScriptDeliveryResult {
  handled: number;
  dropped: boolean;
  modified: boolean;
  data: unknown;
}

const EMPTY_DELIVERY: ScriptDeliveryResult = {
  handled: 0,
  dropped: false,
  modified: false,
  data: null,
};

interface ScriptInvocation {
  logs: number;
  sends: number;
  raw: Buffer | null;
  ambientSessionId: number | null;
}

interface HostTimer {
  handle: ReturnType<typeof setTimeout>;
  repeating: boolean;
  sessionId: number | null;
}

function clip(text: string, maxLength: number): string {
  const trimmed = text.trim();
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength - 1)}…`;
}

/** Turn a host or V8 error into a short message suitable for logs and status. */
function describeScriptError(error: unknown, timeoutMs: number): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/timed out/i.test(raw)) return `Script timed out after ${timeoutMs} ms.`;
  return clip(raw || "Script failed.", MAX_RUNTIME_MESSAGE_LENGTH);
}

function scriptSyntaxError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return clip(raw || "Script could not be compiled.", MAX_RUNTIME_MESSAGE_LENGTH);
}

/** Compile a script without running it; returns an error message or null. */
export function validateScriptSource(source: string, filename = "script.js"): string | null {
  try {
    void new vm.Script(source, { filename });
    return null;
  } catch (error) {
    return scriptSyntaxError(error);
  }
}

/**
 * One compiled script living in its own V8 VM context with Node.js APIs
 * (require, process, Buffer, fetch, ...). The host exchanges JSON strings with
 * the context, enforces sync timeouts and action limits, and owns the timers
 * scheduled through the sandbox's timer API. Scripts are not sandboxed from
 * the OS once Node.js APIs are available.
 */
export class ScriptSandbox {
  private readonly sandbox: Record<string, unknown>;
  private readonly context: vm.Context;
  private dispatchScript: vm.Script | null = null;
  private timerScript: vm.Script | null = null;
  private readonly timers = new Map<number, HostTimer>();
  private currentInvocation: ScriptInvocation | null = null;
  private disposed = false;

  constructor(
    private readonly scriptId: string,
    private readonly scriptsDir: string,
    private readonly callbacks: ScriptSandboxCallbacks,
  ) {
    this.sandbox = {};
    this.context = vm.createContext(this.sandbox, { microtaskMode: "afterEvaluate" });
  }

  /** Bootstrap the Node environment + runtime and run the user's top-level code. Throws on failure. */
  load(source: string): void {
    installNodeEnvironment(this.sandbox, this.scriptId, this.scriptsDir);
    const bridge = (requestJson: string): string => this.handleBridge(requestJson);
    const config = {
      events: [...SCRIPT_EVENT_NAMES],
      maxHandlers: MAX_SCRIPT_HANDLERS,
      bridgeKey: SCRIPT_HOST_KEYS.bridge,
      configKey: SCRIPT_HOST_KEYS.config,
      deliverKey: SCRIPT_HOST_KEYS.deliver,
      runTimerKey: SCRIPT_HOST_KEYS.runTimer,
    };
    Object.defineProperties(this.sandbox, {
      [SCRIPT_HOST_KEYS.bridge]: {
        value: bridge,
        writable: false,
        enumerable: false,
        configurable: true,
      },
      [SCRIPT_HOST_KEYS.config]: {
        value: encodeScriptValue(config),
        writable: false,
        enumerable: false,
        configurable: true,
      },
      [SCRIPT_HOST_KEYS.inbox]: {
        value: "",
        writable: true,
        enumerable: false,
        configurable: false,
      },
      [SCRIPT_HOST_KEYS.timerId]: {
        value: 0,
        writable: true,
        enumerable: false,
        configurable: false,
      },
      [SCRIPT_HOST_KEYS.timerSession]: {
        value: "",
        writable: true,
        enumerable: false,
        configurable: false,
      },
    });

    const runtimeScript = new vm.Script(SCRIPT_RUNTIME_SOURCE, { filename: "cheese-runtime.js" });
    this.runWithInvocation(
      { logs: 0, sends: 0, raw: null, ambientSessionId: null },
      runtimeScript,
      MAX_SCRIPT_LOAD_MS,
      "Cheese script runtime failed to start",
    );
    this.dispatchScript = new vm.Script(
      `globalThis[${JSON.stringify(SCRIPT_HOST_KEYS.deliver)}](globalThis[${JSON.stringify(SCRIPT_HOST_KEYS.inbox)}])`,
      { filename: "cheese-dispatch.js" },
    );
    this.timerScript = new vm.Script(
      `globalThis[${JSON.stringify(SCRIPT_HOST_KEYS.runTimer)}](globalThis[${JSON.stringify(SCRIPT_HOST_KEYS.timerId)}], globalThis[${JSON.stringify(SCRIPT_HOST_KEYS.timerSession)}])`,
      { filename: "cheese-timer.js" },
    );

    try {
      const userScript = new vm.Script(source, { filename: `${this.scriptId}.js` });
      this.runWithInvocation(
        { logs: 0, sends: 0, raw: null, ambientSessionId: null },
        userScript,
        MAX_SCRIPT_LOAD_MS,
      );
    } catch (error) {
      this.dispose();
      throw new Error(describeScriptError(error, MAX_SCRIPT_LOAD_MS));
    }
  }

  dispatchPacket(input: ScriptPacketDeliveryInput): ScriptDeliveryResult {
    const payload = {
      event: input.direction === "incoming" ? "packet.incoming" : "packet.outgoing",
      packet: {
        sessionId: input.sessionId,
        version: input.version,
        state: input.state,
        direction: input.direction,
        name: input.name,
        packetId: input.packetId,
        length: input.raw.length,
        timestamp: input.timestamp,
        data: input.data,
      },
    };
    return this.runDelivery(payload, input.raw, input.sessionId);
  }

  dispatchSessionStart(event: ScriptSessionStartEvent): void {
    this.runDelivery({ event: "session.start", session: event }, null, event.sessionId);
  }

  dispatchSessionEnd(event: ScriptSessionEndEvent): void {
    this.runDelivery({ event: "session.end", session: event }, null, event.sessionId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const timer of this.timers.values()) {
      if (timer.repeating) clearInterval(timer.handle);
      else clearTimeout(timer.handle);
    }
    this.timers.clear();
    this.dispatchScript = null;
    this.timerScript = null;
  }

  private runWithInvocation(
    invocation: ScriptInvocation,
    script: vm.Script,
    timeoutMs: number,
    errorPrefix?: string,
  ): unknown {
    const previous = this.currentInvocation;
    this.currentInvocation = invocation;
    try {
      return script.runInContext(this.context, { timeout: timeoutMs });
    } catch (error) {
      if (errorPrefix) {
        const detail = describeScriptError(error, timeoutMs);
        throw new Error(`${errorPrefix}: ${detail}`);
      }
      throw error;
    } finally {
      this.currentInvocation = previous;
    }
  }

  private runDelivery(
    payload: Record<string, unknown>,
    raw: Buffer | null,
    ambientSessionId: number | null,
  ): ScriptDeliveryResult {
    if (this.disposed || !this.dispatchScript) return { ...EMPTY_DELIVERY };
    try {
      this.sandbox[SCRIPT_HOST_KEYS.inbox] = encodeScriptValue(payload);
    } catch (error) {
      this.reportRuntimeError(
        `Could not encode event data for script: ${describeScriptError(error, MAX_SCRIPT_EXECUTION_MS)}`,
      );
      return { ...EMPTY_DELIVERY };
    }

    const invocation: ScriptInvocation = {
      logs: 0,
      sends: 0,
      raw,
      ambientSessionId,
    };
    try {
      const resultJson = this.runWithInvocation(
        invocation,
        this.dispatchScript,
        MAX_SCRIPT_EXECUTION_MS,
      );
      if (typeof resultJson !== "string") {
        this.reportRuntimeError("Script returned an invalid dispatch result.");
        return { ...EMPTY_DELIVERY };
      }
      const result = decodeScriptValue<Record<string, unknown>>(resultJson);
      const handled = typeof result.handled === "number" ? result.handled : 0;
      const dropped = result.dropped === true;
      const modified = result.modified === true && !dropped;
      return {
        handled,
        dropped,
        modified,
        data: modified ? result.data : null,
      };
    } catch (error) {
      this.reportRuntimeError(describeScriptError(error, MAX_SCRIPT_EXECUTION_MS));
      return { ...EMPTY_DELIVERY };
    }
  }

  private fireTimer(id: number, sessionId: number | null): void {
    if (this.disposed || !this.timerScript) return;
    const invocation: ScriptInvocation = {
      logs: 0,
      sends: 0,
      raw: null,
      ambientSessionId: sessionId,
    };
    this.sandbox[SCRIPT_HOST_KEYS.timerId] = id;
    this.sandbox[SCRIPT_HOST_KEYS.timerSession] = sessionId ?? "";
    try {
      this.runWithInvocation(invocation, this.timerScript, MAX_SCRIPT_EXECUTION_MS);
    } catch (error) {
      this.reportRuntimeError(describeScriptError(error, MAX_SCRIPT_EXECUTION_MS));
    }
  }

  private reportRuntimeError(message: string): void {
    this.callbacks.onRuntimeError(clip(message, MAX_RUNTIME_MESSAGE_LENGTH));
  }

  private handleBridge(requestJson: string): string {
    try {
      const request = decodeScriptValue<unknown>(requestJson);
      if (!isRecord(request) || typeof request.method !== "string") {
        return encodeScriptValue({ ok: false, error: "Malformed script host call." });
      }
      const params = isRecord(request.params) ? request.params : {};
      const value = this.handleBridgeCall(request.method, params);
      return encodeScriptValue({ ok: true, value: value ?? null });
    } catch (error) {
      return encodeScriptValue({
        ok: false,
        error: clip(
          error instanceof Error ? error.message : String(error),
          MAX_BRIDGE_ERROR_LENGTH,
        ),
      });
    }
  }

  private handleBridgeCall(method: string, params: Record<string, unknown>): unknown {
    const invocation = this.currentInvocation;
    switch (method) {
      case "log": {
        if (invocation && invocation.logs >= MAX_SCRIPT_LOG_CALLS_PER_EVENT) return null;
        const level = isLogLevel(params.level) ? params.level : "log";
        const message =
          typeof params.message === "string" ? params.message : String(params.message ?? "");
        if (invocation) invocation.logs += 1;
        this.callbacks.onLog(level, clip(message, MAX_SCRIPT_LOG_MESSAGE_LENGTH));
        return null;
      }
      case "runtimeError": {
        const message = typeof params.message === "string" ? params.message : "Script error.";
        this.reportRuntimeError(message);
        return null;
      }
      case "packetRawHex": {
        if (!invocation?.raw) throw new Error("No packet is being handled.");
        return invocation.raw.toString("hex");
      }
      case "sendPacket": {
        if (invocation && invocation.sends >= MAX_SCRIPT_SENDS_PER_EVENT) {
          throw new Error(`Packet send limit reached (${MAX_SCRIPT_SENDS_PER_EVENT} per event).`);
        }
        const direction = params.direction;
        if (direction !== "incoming" && direction !== "outgoing") {
          throw new Error("Packet direction must be incoming or outgoing.");
        }
        if (typeof params.name !== "string" || !params.name.trim()) {
          throw new Error("Packet name must be a non-empty string.");
        }
        if (!isRecord(params.data)) {
          throw new Error("Packet data must be an object.");
        }
        const requestedSession = params.sessionId;
        if (
          requestedSession !== null &&
          (typeof requestedSession !== "number" ||
            !Number.isSafeInteger(requestedSession) ||
            requestedSession <= 0)
        ) {
          throw new Error("sessionId must be a positive integer.");
        }
        const state = params.state;
        if (state !== null && !isProtocolState(state)) {
          throw new Error("Packet state is not a valid protocol state.");
        }
        const sessionId =
          typeof requestedSession === "number"
            ? requestedSession
            : (invocation?.ambientSessionId ?? null);
        const result = this.callbacks.sendPacket({
          direction,
          name: params.name.trim(),
          data: params.data,
          sessionId,
          state: typeof state === "string" ? (state as ProtocolState) : null,
        });
        if (!result.ok) throw new Error(result.reason);
        if (invocation) invocation.sends += 1;
        return { ok: true, sessionId: result.sessionId };
      }
      case "sessions":
        return this.callbacks.listSessions();
      case "proxyState":
        return this.callbacks.getProxyState();
      case "timerSet": {
        const id = params.id;
        const delayMs = params.delayMs;
        const repeating = params.repeating === true;
        if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
          throw new Error("Invalid timer id.");
        }
        if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0) {
          throw new Error("Timer delay must be a non-negative number.");
        }
        if (this.timers.size >= MAX_SCRIPT_TIMERS) {
          throw new Error(`Timer limit reached (${MAX_SCRIPT_TIMERS} per script).`);
        }
        this.clearHostTimer(id);
        const sessionId = invocation?.ambientSessionId ?? null;
        const fire = () => {
          const timer = this.timers.get(id);
          if (!timer) return;
          if (!repeating) this.timers.delete(id);
          this.fireTimer(id, timer.sessionId);
        };
        const delay = Math.min(Math.floor(delayMs), 2_147_483_647);
        const handle = repeating ? setInterval(fire, delay) : setTimeout(fire, delay);
        handle.unref?.();
        this.timers.set(id, { handle, repeating, sessionId });
        return null;
      }
      case "timerClear": {
        const id = params.id;
        if (typeof id === "number" && Number.isSafeInteger(id)) this.clearHostTimer(id);
        return null;
      }
      default:
        throw new Error(`Unknown script host call: ${method}`);
    }
  }

  private clearHostTimer(id: number): void {
    const existing = this.timers.get(id);
    if (!existing) return;
    if (existing.repeating) clearInterval(existing.handle);
    else clearTimeout(existing.handle);
    this.timers.delete(id);
  }
}

function isLogLevel(value: unknown): value is ScriptLogLevel {
  return typeof value === "string" && (LOG_LEVELS as readonly string[]).includes(value);
}

function isProtocolState(value: unknown): value is ProtocolState {
  return typeof value === "string" && (PROTOCOL_STATES as readonly string[]).includes(value);
}
