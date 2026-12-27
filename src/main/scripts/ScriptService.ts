import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ActionResult } from "@shared/contracts/models";
import {
  MAX_SCRIPTS,
  readScriptInput,
  type ScriptDefinition,
  type ScriptHost,
  type ScriptLogEntry,
  type ScriptRecord,
  type ScriptSessionStartEvent,
  type ScriptsSnapshot,
} from "@shared/scripts";
import { fail, ok } from "@/main/actionResult";
import { ScriptStore } from "@/main/storage/AppStorage";
import { ScriptEngine, type ScriptInterceptDecision, type ScriptPacketInput } from "./ScriptEngine";
import { validateScriptSource } from "./ScriptSandbox";

const DEFAULT_LOG_FLUSH_DELAY_MS = 40;

export interface ScriptServiceOptions {
  dataDir: string;
  host: ScriptHost;
  now: () => number;
  /** Fired after script CRUD, log clearing, or a runtime status transition. */
  onChanged: (snapshot: ScriptsSnapshot) => void;
  /** Fired with batched console entries as scripts log. */
  onLogs: (entries: ScriptLogEntry[]) => void;
  logFlushDelayMs?: number;
}

/**
 * Application service for scripts: persistence, CRUD with validation, the
 * runtime engine, and batched renderer notifications. Implements the packet
 * and session hooks the proxy calls.
 */
export class ScriptService {
  private readonly store: ScriptStore;
  private readonly engine: ScriptEngine;
  private scripts: ScriptRecord[];
  private pendingLogs: ScriptLogEntry[] = [];
  private logFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private mutationDepth = 0;
  private disposed = false;

  constructor(private readonly options: ScriptServiceOptions) {
    this.store = new ScriptStore(options.dataDir);
    this.scripts = this.store.list();
    const scriptsDir = join(options.dataDir, "scripts");
    mkdirSync(scriptsDir, { recursive: true });
    this.engine = new ScriptEngine({
      host: options.host,
      now: options.now,
      scriptsDir,
      onLog: (entry) => this.queueLog(entry),
      onStatusChange: () => this.notifyChanged(),
    });
    this.mutate(() => this.engine.sync(this.scripts));
  }

  snapshot(): ScriptsSnapshot {
    return this.engine.snapshot(this.scripts);
  }

  saveScript(
    input: unknown,
    originalId: unknown = null,
  ): ActionResult<{ script: ScriptRecord; snapshot: ScriptsSnapshot }> {
    let sourceId: string | null = null;
    if (originalId !== undefined && originalId !== null) {
      if (typeof originalId !== "string" || !originalId.trim()) {
        return fail(
          "invalid_script",
          "Invalid script",
          "The original script identifier is invalid.",
        );
      }
      sourceId = originalId.trim();
    }

    const read = readScriptInput(input);
    if (!read.ok) return fail("invalid_script", "Invalid script", read.error);
    const definition: ScriptDefinition = read.script;
    const syntaxError = validateScriptSource(definition.source, "script.js");
    if (syntaxError) {
      return fail(
        "script_syntax_error",
        "Script has a syntax error",
        syntaxError,
        "Fix the JavaScript error and save again.",
      );
    }

    const now = this.options.now();
    const working = structuredClone(this.scripts);
    const nameKey = definition.name.toLowerCase();
    let savedId: string;

    if (sourceId) {
      const index = working.findIndex((entry) => entry.id === sourceId);
      if (index < 0) {
        return fail("script_not_found", "Script not found", "That script no longer exists.");
      }
      const collision = working.some(
        (entry, entryIndex) => entryIndex !== index && entry.name.toLowerCase() === nameKey,
      );
      if (collision) {
        return fail(
          "script_exists",
          "Script name already exists",
          `A script named “${definition.name}” already exists. Choose another name.`,
        );
      }
      const existing = working[index]!;
      working[index] = {
        ...definition,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      savedId = existing.id;
    } else {
      if (working.some((entry) => entry.name.toLowerCase() === nameKey)) {
        return fail(
          "script_exists",
          "Script name already exists",
          `A script named “${definition.name}” already exists. Edit it instead.`,
        );
      }
      if (working.length >= MAX_SCRIPTS) {
        return fail(
          "script_limit",
          "Script limit reached",
          `Cheese supports up to ${MAX_SCRIPTS} scripts. Delete one before adding another.`,
        );
      }
      savedId = `script-${randomUUID()}`;
      working.push({
        ...definition,
        id: savedId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const persisted = this.persist(working);
    if (!persisted.ok) return persisted;
    const script = this.scripts.find((entry) => entry.id === savedId);
    if (!script) {
      return fail(
        "script_save_failed",
        "Could not save script",
        "The saved script could not be read back.",
      );
    }
    return ok({ script: { ...script }, snapshot: this.snapshot() });
  }

  deleteScript(id: unknown): ActionResult<{ snapshot: ScriptsSnapshot }> {
    if (typeof id !== "string" || !id.trim()) {
      return fail("invalid_script", "Invalid script", "The script identifier is invalid.");
    }
    const scriptId = id.trim();
    const existing = this.scripts.find((entry) => entry.id === scriptId);
    if (!existing) {
      return fail("script_not_found", "Script not found", "That script no longer exists.");
    }
    this.engine.clearLogs(scriptId);
    this.pendingLogs = this.pendingLogs.filter((entry) => entry.scriptId !== scriptId);
    return this.persist(this.scripts.filter((entry) => entry.id !== scriptId));
  }

  setScriptEnabled(id: unknown, enabled: unknown): ActionResult<{ snapshot: ScriptsSnapshot }> {
    if (typeof id !== "string" || !id.trim()) {
      return fail("invalid_script", "Invalid script", "The script identifier is invalid.");
    }
    if (typeof enabled !== "boolean") {
      return fail("invalid_script", "Invalid script", "The enabled state must be true or false.");
    }
    const scriptId = id.trim();
    const existing = this.scripts.find((entry) => entry.id === scriptId);
    if (!existing) {
      return fail("script_not_found", "Script not found", "That script no longer exists.");
    }
    if (existing.enabled === enabled) {
      return ok({ snapshot: this.snapshot() });
    }
    const now = this.options.now();
    const next = this.scripts.map((entry) =>
      entry.id === scriptId ? { ...entry, enabled, updatedAt: now } : entry,
    );
    const persisted = this.persist(next);
    if (!persisted.ok) return persisted;
    return ok({ snapshot: this.snapshot() });
  }

  clearLogs(scriptId?: unknown): ActionResult<{ snapshot: ScriptsSnapshot }> {
    let filterId: string | null = null;
    if (scriptId !== undefined && scriptId !== null) {
      if (typeof scriptId !== "string" || !scriptId.trim()) {
        return fail("invalid_script", "Invalid script", "The script identifier is invalid.");
      }
      filterId = scriptId.trim();
    }
    this.engine.clearLogs(filterId);
    this.pendingLogs =
      filterId === null ? [] : this.pendingLogs.filter((entry) => entry.scriptId !== filterId);
    this.notifyChanged();
    return ok({ snapshot: this.snapshot() });
  }

  /* ------------------------------------------------------------------ */
  /* Proxy hooks                                                          */

  /* ------------------------------------------------------------------ */

  interceptPacket(input: ScriptPacketInput): ScriptInterceptDecision {
    return this.engine.interceptPacket(input);
  }

  sessionStarted(event: ScriptSessionStartEvent): void {
    this.engine.sessionStarted(event);
  }

  sessionEnded(sessionId: number): void {
    this.engine.sessionEnded(sessionId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.logFlushTimer) clearTimeout(this.logFlushTimer);
    this.logFlushTimer = null;
    this.pendingLogs = [];
    this.engine.dispose();
  }

  private persist(next: ScriptRecord[]): ActionResult<{ snapshot: ScriptsSnapshot }> {
    let saved: ScriptRecord[];
    try {
      saved = this.store.saveAll(next);
    } catch (error) {
      return fail(
        "script_save_failed",
        "Could not save scripts",
        "Cheese could not write your scripts to app data.",
        "Check that the app data folder is writable, then try again.",
        error instanceof Error ? error.message : String(error),
      );
    }
    this.scripts = saved;
    this.mutate(() => this.engine.sync(this.scripts));
    return ok({ snapshot: this.snapshot() });
  }

  private mutate(work: () => void): void {
    this.mutationDepth += 1;
    try {
      work();
    } finally {
      this.mutationDepth -= 1;
    }
    if (this.mutationDepth === 0) this.notifyChanged();
  }

  private notifyChanged(): void {
    if (this.mutationDepth > 0 || this.disposed) return;
    try {
      this.options.onChanged(this.snapshot());
    } catch {
      // Renderer notifications are best-effort and must never break packet flow.
    }
  }

  private queueLog(entry: ScriptLogEntry): void {
    if (this.disposed) return;
    this.pendingLogs.push(entry);
    if (this.pendingLogs.length > 500) {
      this.pendingLogs.splice(0, this.pendingLogs.length - 500);
    }
    if (this.logFlushTimer) return;
    const delay = this.options.logFlushDelayMs ?? DEFAULT_LOG_FLUSH_DELAY_MS;
    this.logFlushTimer = setTimeout(() => this.flushLogs(), delay);
    this.logFlushTimer.unref?.();
  }

  private flushLogs(): void {
    this.logFlushTimer = null;
    if (this.disposed) return;
    const entries = this.pendingLogs;
    this.pendingLogs = [];
    if (entries.length === 0) return;
    try {
      this.options.onLogs(entries);
    } catch {
      // Best-effort notification.
    }
  }
}
