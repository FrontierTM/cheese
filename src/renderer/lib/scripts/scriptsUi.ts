import {
  emptyScriptsSnapshot,
  MAX_SCRIPT_LOGS,
  MAX_SCRIPT_NAME_LENGTH,
  SCRIPT_EXAMPLE,
  type ScriptLogEntry,
  type ScriptRecord,
  type ScriptRuntimeStatus,
  type ScriptsSnapshot,
} from "@shared/scripts";

export interface ScriptDraft {
  /** null while composing a brand-new script. */
  id: string | null;
  name: string;
  description: string;
  source: string;
  enabled: boolean;
}

export interface ScriptStatusMeta {
  label: string;
  dot: string;
  text: string;
  chip: string;
}

export const SCRIPT_STATUS_META: Record<ScriptRuntimeStatus["state"], ScriptStatusMeta> = {
  ready: {
    label: "Running",
    dot: "bg-mint",
    text: "text-mint",
    chip: "border-mint/30 bg-mint/10 text-mint",
  },
  error: {
    label: "Error",
    dot: "bg-rose-400",
    text: "text-rose-300",
    chip: "border-rose-400/30 bg-rose-500/10 text-rose-300",
  },
  disabled: {
    label: "Off",
    dot: "bg-cream-faint",
    text: "text-cream-faint",
    chip: "border-line-strong bg-surface-3 text-cream-faint",
  },
};

export function statusMetaFor(
  status: ScriptRuntimeStatus | undefined,
  enabled: boolean,
): ScriptStatusMeta {
  if (!enabled) return SCRIPT_STATUS_META.disabled;
  return SCRIPT_STATUS_META[status?.state === "error" ? "error" : "ready"];
}

export function scriptDraftFromRecord(record: ScriptRecord): ScriptDraft {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    source: record.source,
    enabled: record.enabled,
  };
}

/** Unique starter name that fits the shared name limit. */
export function suggestScriptName(existing: readonly Pick<ScriptRecord, "name">[]): string {
  const taken = new Set(existing.map((script) => script.name.toLowerCase()));
  for (let index = 1; index <= 999; index += 1) {
    const base = index === 1 ? "Untitled script" : `Untitled script ${index}`;
    const candidate = base.slice(0, MAX_SCRIPT_NAME_LENGTH);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return "Untitled script";
}

export function newScriptDraft(existing: readonly Pick<ScriptRecord, "name">[]): ScriptDraft {
  return {
    id: null,
    name: suggestScriptName(existing),
    description: "",
    source: SCRIPT_EXAMPLE,
    enabled: true,
  };
}

export function isDraftDirty(draft: ScriptDraft, record: ScriptRecord | null): boolean {
  if (!record) return true;
  return (
    draft.name !== record.name ||
    draft.description !== record.description ||
    draft.source !== record.source ||
    draft.enabled !== record.enabled
  );
}

export function scriptsStatsLine(
  scripts: readonly ScriptRecord[],
  statuses: Readonly<Record<string, ScriptRuntimeStatus>>,
): string {
  const enabled = scripts.filter((script) => script.enabled).length;
  const errors = scripts.filter(
    (script) => script.enabled && statuses[script.id]?.state === "error",
  ).length;
  const parts = [
    `${scripts.length} ${scripts.length === 1 ? "script" : "scripts"}`,
    `${enabled} enabled`,
  ];
  if (errors > 0) parts.push(`${errors} ${errors === 1 ? "error" : "errors"}`);
  return parts.join(" · ");
}

export function logsForScript(
  logs: readonly ScriptLogEntry[],
  scriptId: string | null,
): ScriptLogEntry[] {
  return scriptId === null ? [...logs] : logs.filter((entry) => entry.scriptId === scriptId);
}

export function appendScriptLogs(
  current: readonly ScriptLogEntry[],
  incoming: readonly ScriptLogEntry[],
): ScriptLogEntry[] {
  if (incoming.length === 0) return [...current];
  const seen = new Set(current.map((entry) => entry.id));
  const fresh = incoming.filter((entry) => !seen.has(entry.id));
  if (fresh.length === 0) return [...current];
  return [...current, ...fresh].slice(-MAX_SCRIPT_LOGS);
}

export function logLevelClass(level: ScriptLogEntry["level"]): string {
  switch (level) {
    case "error":
      return "text-rose-300";
    case "warn":
      return "text-amber-300";
    case "info":
      return "text-sky-300";
    case "debug":
      return "text-cream-faint";
    default:
      return "text-cream-dim";
  }
}

export function scriptLineCount(source: string): number {
  if (!source) return 1;
  return source.split("\n").length;
}

/** Defensive snapshot normalization for bootstrap data. */
export function sanitizeScriptsSnapshot(value: unknown): ScriptsSnapshot {
  if (!value || typeof value !== "object") return emptyScriptsSnapshot();
  const raw = value as Partial<ScriptsSnapshot>;
  if (!Array.isArray(raw.scripts)) return emptyScriptsSnapshot();
  const statuses =
    raw.statuses && typeof raw.statuses === "object" && !Array.isArray(raw.statuses)
      ? { ...raw.statuses }
      : {};
  const logs = Array.isArray(raw.logs) ? raw.logs.slice(-MAX_SCRIPT_LOGS) : [];
  return { scripts: raw.scripts, statuses, logs };
}
