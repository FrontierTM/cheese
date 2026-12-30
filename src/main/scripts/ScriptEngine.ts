import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import {
  emptyScriptRuntimeStatus,
  MAX_SCRIPT_LOG_MESSAGE_LENGTH,
  MAX_SCRIPT_LOGS,
  type ScriptHost,
  type ScriptLogEntry,
  type ScriptLogLevel,
  type ScriptRecord,
  type ScriptRuntimeStatus,
  type ScriptSendPacketResult,
  type ScriptSessionEndEvent,
  type ScriptSessionStartEvent,
  type ScriptsSnapshot,
} from "@shared/scripts";
import { isRecord } from "@shared/validation/guards";
import { serializePacket } from "@/main/protocol/packetSerialize";
import { validateAndEncodePacket } from "@/main/protocol/packetSyntax";
import { ScriptSandbox } from "./ScriptSandbox";

export type ScriptInterceptDecision =
  { action: "allow" } | { action: "drop" } | { action: "replace"; raw: Buffer; data: unknown };

export interface ScriptPacketInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  packetId: number;
  data: unknown;
  raw: Buffer;
  timestamp: number;
}

export interface ScriptEngineOptions {
  host: ScriptHost;
  now: () => number;
  /** Directory that relative script require() paths resolve from. */
  scriptsDir: string;
  onLog: (entry: ScriptLogEntry) => void;
  onStatusChange: () => void;
}

interface LoadedScript {
  record: ScriptRecord;
  status: ScriptRuntimeStatus;
  sandbox: ScriptSandbox;
}

const ALLOW: ScriptInterceptDecision = { action: "allow" };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runtime core for event-driven scripts. Owns loaded script runtimes, status,
 * logs, and session event delivery. Persistence and RPC live in ScriptService;
 * packet transport lives in the proxy.
 */
export class ScriptEngine {
  private readonly loaded = new Map<string, LoadedScript>();
  private readonly statuses = new Map<string, ScriptRuntimeStatus>();
  private readonly order: string[] = [];
  private sessionStart: { version: string; startedAt: number } | null = null;
  private readonly logs: ScriptLogEntry[] = [];
  private nextLogId = 1;
  private disposed = false;

  constructor(private readonly options: ScriptEngineOptions) {}

  /** Reconcile the enabled runtimes with the persisted script list. */
  sync(scripts: readonly ScriptRecord[]): void {
    if (this.disposed) return;
    const byId = new Map(scripts.map((script) => [script.id, script]));
    for (const id of [...this.statuses.keys()]) {
      if (!byId.has(id)) this.statuses.delete(id);
    }
    for (const [id, entry] of [...this.loaded.entries()]) {
      const next = byId.get(id);
      if (next) {
        const changed =
          !next.enabled || next.name !== entry.record.name || next.source !== entry.record.source;
        if (!changed) {
          entry.record = next;
          continue;
        }
      }
      entry.sandbox.dispose();
      this.loaded.delete(id);
    }

    for (const script of scripts) {
      if (!script.enabled) {
        this.statuses.set(script.id, emptyScriptRuntimeStatus("disabled"));
        continue;
      }
      if (this.loaded.has(script.id)) continue;
      this.loadScript(script);
    }

    this.order.length = 0;
    for (const script of scripts) {
      if (this.loaded.has(script.id)) this.order.push(script.id);
    }
  }

  getStatus(scriptId: string): ScriptRuntimeStatus {
    return { ...(this.statuses.get(scriptId) ?? emptyScriptRuntimeStatus("disabled")) };
  }

  getLogs(scriptId?: string | null): ScriptLogEntry[] {
    const entries =
      typeof scriptId === "string"
        ? this.logs.filter((entry) => entry.scriptId === scriptId)
        : this.logs;
    return entries.map((entry) => ({ ...entry }));
  }

  /** Build the renderer/MCP snapshot for the given persisted scripts. */
  snapshot(scripts: readonly ScriptRecord[]): ScriptsSnapshot {
    const statuses: Record<string, ScriptRuntimeStatus> = {};
    for (const script of scripts) {
      statuses[script.id] = this.getStatus(script.id);
    }
    return {
      scripts: scripts.map((script) => ({ ...script })),
      statuses,
      logs: this.getLogs(),
    };
  }

  clearLogs(scriptId?: string | null): void {
    if (typeof scriptId === "string") {
      for (let index = this.logs.length - 1; index >= 0; index -= 1) {
        if (this.logs[index]?.scriptId === scriptId) this.logs.splice(index, 1);
      }
      return;
    }
    this.logs.length = 0;
  }

  sessionStarted(event: ScriptSessionStartEvent): void {
    if (this.disposed) return;
    this.sessionStart = { version: event.version, startedAt: event.timestamp };
    for (const entry of this.activeEntries()) {
      entry.sandbox.dispatchSessionStart(event);
    }
  }

  sessionEnded(): void {
    if (this.disposed) return;
    const started = this.sessionStart;
    const now = this.options.now();
    const event: ScriptSessionEndEvent = {
      version: started?.version ?? null,
      timestamp: now,
      durationMs: started ? Math.max(0, now - started.startedAt) : 0,
    };
    this.sessionStart = null;
    for (const entry of this.activeEntries()) {
      entry.sandbox.dispatchSessionEnd(event);
    }
  }

  interceptPacket(input: ScriptPacketInput): ScriptInterceptDecision {
    if (this.disposed || this.order.length === 0) return ALLOW;
    let currentData = input.data;
    let currentRaw: Buffer | null = null;
    let modified = false;
    let modifier: LoadedScript | null = null;

    for (const id of [...this.order]) {
      const entry = this.loaded.get(id);
      if (!entry) continue;
      const result = entry.sandbox.dispatchPacket({ ...input, data: currentData });
      if (result.handled > 0) entry.status.eventsHandled += 1;
      if (result.dropped) {
        entry.status.actionsTaken += 1;
        return { action: "drop" };
      }
      if (!result.modified) continue;
      if (result.unsafe) {
        entry.status.actionsTaken += 1;
        currentData = result.data;
        currentRaw = null;
        modified = true;
        modifier = entry;
        continue;
      }
      if (!isRecord(result.data)) {
        this.recordRuntimeError(
          entry.record.id,
          entry.record.name,
          `Replaced ${input.name} data with a non-object value; the change was ignored.`,
        );
        continue;
      }
      const validation = validateAndEncodePacket({
        version: input.version,
        state: input.state,
        direction: input.direction,
        name: input.name,
        data: result.data,
      });
      if (!validation.ok) {
        this.recordRuntimeError(
          entry.record.id,
          entry.record.name,
          `Modified ${input.name} failed packet syntax validation: ${validation.errors.join(" ")} The change was ignored.`,
        );
        continue;
      }
      entry.status.actionsTaken += 1;
      currentData = validation.data;
      currentRaw = validation.raw;
      modified = true;
      modifier = entry;
    }

    if (!modified || !modifier) return ALLOW;
    if (!isRecord(currentData)) {
      this.recordRuntimeError(
        modifier.record.id,
        modifier.record.name,
        `Replaced ${input.name} data with a non-object value; packet left unchanged.`,
      );
      return ALLOW;
    }
    if (currentRaw) {
      return { action: "replace", raw: currentRaw, data: currentData };
    }
    try {
      const raw = serializePacket({
        version: input.version,
        state: input.state,
        direction: input.direction,
        name: input.name,
        data: currentData,
      });
      return { action: "replace", raw, data: currentData };
    } catch (error) {
      this.recordRuntimeError(
        modifier.record.id,
        modifier.record.name,
        `Could not re-encode ${input.name} after an unsafe script change: ${errorMessage(error)}`,
      );
      return ALLOW;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.loaded.values()) entry.sandbox.dispose();
    this.loaded.clear();
    this.order.length = 0;
    this.sessionStart = null;
  }

  private activeEntries(): LoadedScript[] {
    return this.order
      .map((id) => this.loaded.get(id))
      .filter((entry): entry is LoadedScript => Boolean(entry));
  }

  private loadScript(script: ScriptRecord): void {
    const status: ScriptRuntimeStatus = {
      state: "ready",
      lastError: null,
      loadedAt: this.options.now(),
      eventsHandled: 0,
      actionsTaken: 0,
    };
    this.statuses.set(script.id, status);
    const sandbox = new ScriptSandbox(script.id, this.options.scriptsDir, {
      onLog: (level, message) => this.appendLog(script.id, script.name, level, message),
      onRuntimeError: (message) => this.recordRuntimeError(script.id, script.name, message),
      sendPacket: (action) => this.sendPacket(script.id, action),
      getSession: () => this.options.host.getSession(),
      getProxyState: () => this.options.host.getProxyState(),
    });
    try {
      sandbox.load(script.source);
      this.loaded.set(script.id, { record: script, status, sandbox });
    } catch (error) {
      status.state = "error";
      status.lastError = errorMessage(error);
      status.loadedAt = null;
      this.appendLog(script.id, script.name, "error", status.lastError);
      sandbox.dispose();
    }
  }

  private sendPacket(
    scriptId: string,
    action: Parameters<ScriptHost["sendPacket"]>[0],
  ): ScriptSendPacketResult {
    const result = this.options.host.sendPacket(action);
    if (result.ok) {
      const status = this.statuses.get(scriptId);
      if (status) status.actionsTaken += 1;
    }
    return result;
  }

  private appendLog(
    scriptId: string,
    scriptName: string,
    level: ScriptLogLevel,
    message: string,
  ): void {
    const clipped =
      message.length <= MAX_SCRIPT_LOG_MESSAGE_LENGTH
        ? message
        : `${message.slice(0, MAX_SCRIPT_LOG_MESSAGE_LENGTH - 1)}…`;
    const entry: ScriptLogEntry = {
      id: this.nextLogId++,
      scriptId,
      scriptName,
      level,
      message: clipped,
      timestamp: this.options.now(),
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_SCRIPT_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_SCRIPT_LOGS);
    }
    this.options.onLog(entry);
  }

  private recordRuntimeError(scriptId: string, scriptName: string, message: string): void {
    this.appendLog(scriptId, scriptName, "error", message);
    const status = this.statuses.get(scriptId);
    if (!status) return;
    const changed = status.state !== "error" || status.lastError !== message;
    status.state = "error";
    status.lastError = message;
    if (changed) this.options.onStatusChange();
  }
}
