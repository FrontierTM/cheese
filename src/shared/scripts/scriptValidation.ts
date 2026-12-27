import { hasControlCharacters, isRecord } from "@shared/validation/guards";
import {
  MAX_SCRIPT_DESCRIPTION_LENGTH,
  MAX_SCRIPT_NAME_LENGTH,
  MAX_SCRIPT_SOURCE_LENGTH,
  type ScriptDefinition,
  type ScriptRecord,
} from "./scriptTypes";

export type ScriptInputReadResult =
  { ok: true; script: ScriptDefinition } | { ok: false; error: string };

const SCRIPT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * Validate and normalize an untrusted script payload. Source is kept verbatim
 * (only rejected when blank, oversized, or containing NUL bytes).
 */
export function readScriptInput(value: unknown): ScriptInputReadResult {
  if (!isRecord(value)) return { ok: false, error: "Script must be an object." };

  if (typeof value.name !== "string") return { ok: false, error: "Script name is required." };
  const name = value.name.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, error: "Script name is required." };
  if (name.length > MAX_SCRIPT_NAME_LENGTH) {
    return {
      ok: false,
      error: `Script name must be at most ${MAX_SCRIPT_NAME_LENGTH} characters.`,
    };
  }
  if (hasControlCharacters(name)) {
    return { ok: false, error: "Script name cannot contain control characters." };
  }

  let description = "";
  if (value.description !== undefined) {
    if (typeof value.description !== "string") {
      return { ok: false, error: "Script description must be text." };
    }
    description = value.description.trim();
    if (description.length > MAX_SCRIPT_DESCRIPTION_LENGTH) {
      return {
        ok: false,
        error: `Script description must be at most ${MAX_SCRIPT_DESCRIPTION_LENGTH} characters.`,
      };
    }
    if (hasControlCharacters(description)) {
      return { ok: false, error: "Script description cannot contain control characters." };
    }
  }

  if (typeof value.source !== "string") {
    return { ok: false, error: "Script source must be JavaScript text." };
  }
  const source = value.source;
  if (source.length > MAX_SCRIPT_SOURCE_LENGTH) {
    return {
      ok: false,
      error: `Script source must be at most ${Math.round(MAX_SCRIPT_SOURCE_LENGTH / 1024)} KB.`,
    };
  }
  if (source.includes("\u0000")) {
    return { ok: false, error: "Script source cannot contain NUL bytes." };
  }
  if (!source.trim()) {
    return { ok: false, error: "Script source cannot be empty." };
  }

  if (typeof value.enabled !== "boolean") {
    return { ok: false, error: "Script enabled state must be true or false." };
  }

  return {
    ok: true,
    script: { name, description, source, enabled: value.enabled },
  };
}

/** Validate one persisted or imported record; returns null when malformed. */
export function readScriptRecord(value: unknown): ScriptRecord | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !SCRIPT_ID_PATTERN.test(value.id)) return null;
  const parsed = readScriptInput(value);
  if (!parsed.ok) return null;
  const createdAt =
    typeof value.createdAt === "number" && Number.isFinite(value.createdAt) ? value.createdAt : 0;
  const updatedAt =
    typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0;
  return { id: value.id, ...parsed.script, createdAt, updatedAt };
}

/** Drop the identity fields when copying a script into another format if needed. */
export function stripScriptIdentity(record: ScriptRecord): ScriptDefinition {
  return {
    name: record.name,
    description: record.description,
    source: record.source,
    enabled: record.enabled,
  };
}
