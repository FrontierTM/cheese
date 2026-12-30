import type { PacketDirection, ProtocolState } from "@shared/contracts/models";

/** Hard limits shared by validation, the runtime, the editor, and reference docs. */
export const MAX_SCRIPTS = 32;
export const MAX_SCRIPT_NAME_LENGTH = 64;
export const MAX_SCRIPT_DESCRIPTION_LENGTH = 240;
export const MAX_SCRIPT_SOURCE_LENGTH = 64 * 1024;
export const MAX_SCRIPT_LOGS = 250;
export const MAX_SCRIPT_LOG_MESSAGE_LENGTH = 600;
export const MAX_SCRIPT_HANDLERS = 64;
export const MAX_SCRIPT_LOG_CALLS_PER_EVENT = 20;
export const MAX_SCRIPT_SENDS_PER_EVENT = 16;
export const MAX_SCRIPT_TIMERS = 32;
/** Synchronous execution budget for one event dispatch or timer callback. */
export const MAX_SCRIPT_EXECUTION_MS = 50;
/** Execution budget for loading and running a script's top-level code. */
export const MAX_SCRIPT_LOAD_MS = 250;

export const SCRIPTS_EXPORT_FORMAT = "cheese-scripts@1";

/** Events a script can subscribe to with `cheese.on(event, handler)`. */
export const SCRIPT_EVENT_NAMES = [
  "packet",
  "packet.incoming",
  "packet.outgoing",
  "session.start",
  "session.end",
] as const;

export type ScriptEventName = (typeof SCRIPT_EVENT_NAMES)[number];

export interface ScriptEventDoc {
  name: ScriptEventName;
  summary: string;
}

export const SCRIPT_EVENTS: readonly ScriptEventDoc[] = [
  {
    name: "packet",
    summary: "Every relayed packet, both directions. Handlers run in registration order.",
  },
  {
    name: "packet.incoming",
    summary: "Server to client. Return false or call event.drop() to stop it.",
  },
  {
    name: "packet.outgoing",
    summary: "Client to server. Edit event.data, then call event.modify().",
  },
  {
    name: "session.start",
    summary:
      "Client connected. Upstream login may still be pending; send from packet events or timers.",
  },
  {
    name: "session.end",
    summary: "Session closed. Its sockets are no longer writable.",
  },
];

export interface ScriptApiDoc {
  signature: string;
  summary: string;
}

export const SCRIPT_API_REFERENCE: readonly ScriptApiDoc[] = [
  {
    signature: "cheese.on(event, handler)",
    summary: "Listen to an event. Returns an unsubscribe function.",
  },
  {
    signature: "event fields",
    summary:
      "Packet events: version, state, direction, name, packetId, length, timestamp, data, rawHex.",
  },
  {
    signature: "event.drop() / return false",
    summary: "Drop the packet. It is not forwarded or captured.",
  },
  {
    signature: "event.modify() / event.setData(data)",
    summary:
      "Validate the edited decoded data against the packet schema, re-encode it, and forward it. Invalid data logs an error and the change is ignored.",
  },
  {
    signature: "event.modifyUnsafe() / event.setDataUnsafe(data)",
    summary: "Re-encode edited data without schema validation (deliberate malformed packets).",
  },
  {
    signature: "cheese.sendToServer(name, data?, options?)",
    summary:
      "Validate and send to the upstream server in the active session. options: { state? }. Invalid syntax throws without sending.",
  },
  {
    signature: "cheese.sendToClient(name, data?, options?)",
    summary:
      "Validate and send to the local client in the active session. options: { state? }. Invalid syntax throws without sending.",
  },
  {
    signature: "cheese.sendToServerUnsafe(name, data?, options?)",
    summary:
      "Send to the upstream server without schema validation (deliberate malformed packets).",
  },
  {
    signature: "cheese.sendToClientUnsafe(name, data?, options?)",
    summary: "Send to the local client without schema validation (deliberate malformed packets).",
  },
  {
    signature: "cheese.session() · cheese.proxyState()",
    summary: "Read the active session (or null) and the current proxy state.",
  },
  {
    signature: "console.log / info / warn / error / debug",
    summary: "Write to the script console.",
  },
  {
    signature: "setTimeout · setInterval · setImmediate · queueMicrotask",
    summary: "Schedule callbacks. Timers and immediates are cleared on reload or disable.",
  },
  {
    signature: "require(id) · module · exports",
    summary:
      "CommonJS require(): Node.js built-ins, helper files relative to the app-data scripts folder, or installed packages.",
  },
  {
    signature: "process · Buffer · fetch · URL · crypto",
    summary: "Node.js and Web globals are available inside scripts.",
  },
];

export const SCRIPT_LIMITS: readonly string[] = [
  `Up to ${MAX_SCRIPTS} scripts, ${MAX_SCRIPT_NAME_LENGTH}-character names, ${Math.round(MAX_SCRIPT_SOURCE_LENGTH / 1024)} KB of source each`,
  `${MAX_SCRIPT_EXECUTION_MS} ms sync budget per event and timer callback; ${MAX_SCRIPT_LOAD_MS} ms for top-level code`,
  `${MAX_SCRIPT_SENDS_PER_EVENT} sent packets and ${MAX_SCRIPT_LOG_CALLS_PER_EVENT} log lines per event`,
  `${MAX_SCRIPT_TIMERS} timers per script; ${MAX_SCRIPT_LOGS} console lines kept`,
];

export const SCRIPT_EXAMPLE = `// Example: log chat traffic and watch session lifecycle.
// Packet decisions and sync handlers share a ${MAX_SCRIPT_EXECUTION_MS} ms budget per event.

cheese.on("session.start", (event) => {
  console.log("Session connected (" + event.version + ")");
});

cheese.on("packet.incoming", (event) => {
  if (event.name !== "player_chat") return;
  console.log("Incoming chat:", event.data);
});

cheese.on("packet.outgoing", (event) => {
  if (event.name !== "chat_command") return;
  console.log("Outgoing command:", event.data.command);
});

cheese.on("session.end", (event) => {
  console.log("Session ended after " + event.durationMs + " ms");
});

// Drop a packet:     return false;
// Rewrite a packet:  event.data.someField = 1; event.modify();
// Send a packet:     cheese.sendToServer("keep_alive", { keepAliveId: 1n });
// Unsafe variants:   event.modifyUnsafe(); cheese.sendToServerUnsafe(name, data);
// Node.js APIs:      const fs = require("node:fs");
`;

/** Persisted, user-editable fields of one script. */
export interface ScriptDefinition {
  name: string;
  description: string;
  source: string;
  enabled: boolean;
}

export interface ScriptRecord extends ScriptDefinition {
  id: string;
  createdAt: number;
  updatedAt: number;
}

export type ScriptRuntimeState = "disabled" | "ready" | "error";

export interface ScriptRuntimeStatus {
  state: ScriptRuntimeState;
  /** Last load or runtime error; cleared on reload or enable. */
  lastError: string | null;
  /** Timestamp when the current runtime loaded, or null when disabled or failed. */
  loadedAt: number | null;
  /** Events delivered to at least one handler since the script loaded. */
  eventsHandled: number;
  /** Packets dropped/rewritten or packets sent by the script since load. */
  actionsTaken: number;
}

export type ScriptLogLevel = "log" | "info" | "warn" | "error" | "debug";

export interface ScriptLogEntry {
  id: number;
  scriptId: string;
  scriptName: string;
  level: ScriptLogLevel;
  message: string;
  timestamp: number;
}

/** Everything the UI, MCP tools, and bootstrap need for the Scripts page. */
export interface ScriptsSnapshot {
  scripts: ScriptRecord[];
  statuses: Record<string, ScriptRuntimeStatus>;
  logs: ScriptLogEntry[];
}

export function emptyScriptRuntimeStatus(
  state: ScriptRuntimeState = "disabled",
): ScriptRuntimeStatus {
  return { state, lastError: null, loadedAt: null, eventsHandled: 0, actionsTaken: 0 };
}

export function emptyScriptsSnapshot(): ScriptsSnapshot {
  return { scripts: [], statuses: {}, logs: [] };
}

/** Session facts available to `session.start` handlers. */
export interface ScriptSessionStartEvent {
  version: string;
  targetHost: string;
  targetPort: number;
  timestamp: number;
}

/** Session facts available to `session.end` handlers. */
export interface ScriptSessionEndEvent {
  version: string | null;
  timestamp: number;
  durationMs: number;
}

export interface ScriptSessionSummary {
  version: string;
  targetHost: string;
  targetPort: number;
  startedAt: number;
}

export interface ScriptSendPacketRequest {
  /** "incoming" delivers to the local client; "outgoing" sends to the upstream server. */
  direction: PacketDirection;
  name: string;
  data: Record<string, unknown>;
  /** null keeps the target peer's current protocol state. */
  state: ProtocolState | null;
  /** Skip packet syntax validation and field normalization (deliberate malformed packets). */
  unsafe: boolean;
}

export type ScriptSendPacketResult = { ok: true } | { ok: false; reason: string };

/** Capabilities the script runtime needs from the proxy host. */
export interface ScriptHost {
  sendPacket(request: ScriptSendPacketRequest): ScriptSendPacketResult;
  getSession(): ScriptSessionSummary | null;
  getProxyState(): import("@shared/contracts/models").ProxyState;
}

export interface ScriptApiReference {
  events: readonly ScriptEventDoc[];
  api: readonly ScriptApiDoc[];
  limits: readonly string[];
  example: string;
  notes: readonly string[];
}

export const SCRIPT_API_NOTES: readonly string[] = [
  "Full Node.js access via CommonJS require() and Node/Web globals (process, fs, fetch, child_process, ...) running as the Cheese user. Enable only scripts you trust.",
  "Packet decisions are synchronous: call drop() or modify() before the first await. Async work and Node callbacks continue after the handler returns; handle their errors.",
  "Sync errors and timeouts leave the packet unchanged and keep the script errored until you save or re-enable it.",
  "64-bit integers arrive as BigInt and bytes as Uint8Array; event.modify() preserves both.",
  "event.modify()/setData() and cheese.sendToServer()/sendToClient() validate decoded fields against the packet schema and reject corrupted data; use modifyUnsafe()/setDataUnsafe() or sendToServerUnsafe()/sendToClientUnsafe() only for deliberate malformed-packet testing.",
];

export function scriptApiReference(): ScriptApiReference {
  return {
    events: SCRIPT_EVENTS,
    api: SCRIPT_API_REFERENCE,
    limits: SCRIPT_LIMITS,
    example: SCRIPT_EXAMPLE,
    notes: SCRIPT_API_NOTES,
  };
}
