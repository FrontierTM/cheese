import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { compileGlobRegex } from "@shared/text/glob";
import { hasControlCharacters, isRecord } from "@shared/validation/guards";
import { type FieldBudget, readFieldSpec } from "./codecFieldValidation";
import {
  CODEC_MANIFEST_FORMAT,
  type CodecDefinitionResult,
  type CodecFieldSpec,
  type CodecManifestParseResult,
  MAX_CODEC_CHANNEL_LENGTH,
  MAX_CODEC_CHANNELS,
  MAX_CODEC_DESCRIPTION_LENGTH,
  MAX_CODEC_ID_LENGTH,
  MAX_CODEC_MANIFEST_JSON_LENGTH,
  MAX_CODEC_NAME_LENGTH,
  MAX_CODEC_STATES,
  MAX_CODEC_VERSION_PATTERN_LENGTH,
  MAX_CODEC_VERSION_PATTERNS,
  MAX_CUSTOM_CODECS,
  type PayloadCodecDefinition,
} from "./codecTypes";

export { isCodecPrimitiveType } from "./codecFieldValidation";

const PROTOCOL_STATES: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];

const DIRECTIONS: readonly PacketDirection[] = ["incoming", "outgoing"];

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

function readOptionalList(
  raw: unknown,
  path: string,
  allowed: readonly string[],
  unique: boolean,
): { ok: true; values: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, values: [] };
  if (!Array.isArray(raw)) return { ok: false, error: `${path} must be a list of strings.` };
  const values: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !item.trim()) {
      return { ok: false, error: `${path} entries must be non-empty strings.` };
    }
    const value = item.trim();
    if (!allowed.includes(value)) {
      return {
        ok: false,
        error: `${path} value “${value}” must be one of ${allowed.join(", ")}.`,
      };
    }
    if (unique) {
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
    }
    values.push(value);
  }
  return { ok: true, values };
}

/** Validate and normalize one untrusted codec definition. */
export function readCodecDefinition(value: unknown): CodecDefinitionResult {
  if (!isRecord(value)) return { ok: false, error: "Codec definition must be an object." };

  if (typeof value.id !== "string") return { ok: false, error: "Codec id must be text." };
  const id = value.id.trim();
  if (!id || id.length > MAX_CODEC_ID_LENGTH || !ID_PATTERN.test(id)) {
    return {
      ok: false,
      error: `Codec id must be 1–${MAX_CODEC_ID_LENGTH} characters: letters, numbers, _, ., :, or -.`,
    };
  }
  if (id.toLowerCase().startsWith("builtin:")) {
    return { ok: false, error: "Codec ids starting with builtin: are reserved." };
  }

  if (typeof value.name !== "string" || !value.name.trim()) {
    return { ok: false, error: "Codec name is required." };
  }
  const name = value.name.trim();
  if (name.length > MAX_CODEC_NAME_LENGTH) {
    return { ok: false, error: `Codec name must be at most ${MAX_CODEC_NAME_LENGTH} characters.` };
  }
  if (hasControlCharacters(name)) {
    return { ok: false, error: "Codec name cannot contain control characters." };
  }

  let description = "";
  if (value.description !== undefined) {
    if (typeof value.description !== "string") {
      return { ok: false, error: "Codec description must be text." };
    }
    description = value.description.trim();
    if (description.length > MAX_CODEC_DESCRIPTION_LENGTH) {
      return {
        ok: false,
        error: `Codec description must be at most ${MAX_CODEC_DESCRIPTION_LENGTH} characters.`,
      };
    }
    if (hasControlCharacters(description)) {
      return { ok: false, error: "Codec description cannot contain control characters." };
    }
  }

  if (!Array.isArray(value.channels) || value.channels.length === 0) {
    return { ok: false, error: "A codec needs at least one channel identifier." };
  }
  if (value.channels.length > MAX_CODEC_CHANNELS) {
    return { ok: false, error: `A codec can list at most ${MAX_CODEC_CHANNELS} channels.` };
  }
  const channels: string[] = [];
  const seenChannels = new Set<string>();
  for (const item of value.channels) {
    if (typeof item !== "string" || !item.trim()) {
      return { ok: false, error: "channels entries must be non-empty strings." };
    }
    const channel = item.trim();
    if (channel.length > MAX_CODEC_CHANNEL_LENGTH) {
      return {
        ok: false,
        error: `Channel identifiers must be at most ${MAX_CODEC_CHANNEL_LENGTH} characters.`,
      };
    }
    const key = channel.toLowerCase();
    if (seenChannels.has(key)) continue;
    seenChannels.add(key);
    channels.push(channel);
  }

  const statesResult = readOptionalList(value.states, "states", PROTOCOL_STATES, true);
  if (!statesResult.ok) return statesResult;
  if (statesResult.values.length > MAX_CODEC_STATES) {
    return { ok: false, error: `states can contain at most ${MAX_CODEC_STATES} entries.` };
  }
  const directionsResult = readOptionalList(value.directions, "directions", DIRECTIONS, true);
  if (!directionsResult.ok) return directionsResult;

  if (value.versions !== undefined) {
    if (!Array.isArray(value.versions)) {
      return { ok: false, error: "versions must be a list of version patterns." };
    }
    if (value.versions.length > MAX_CODEC_VERSION_PATTERNS) {
      return {
        ok: false,
        error: `versions can contain at most ${MAX_CODEC_VERSION_PATTERNS} patterns.`,
      };
    }
  }
  const versions: string[] = [];
  for (const item of (value.versions as unknown[] | undefined) ?? []) {
    if (typeof item !== "string" || !item.trim()) {
      return { ok: false, error: "versions entries must be non-empty strings." };
    }
    const pattern = item.trim();
    if (pattern.length > MAX_CODEC_VERSION_PATTERN_LENGTH) {
      return {
        ok: false,
        error: `Version patterns must be at most ${MAX_CODEC_VERSION_PATTERN_LENGTH} characters.`,
      };
    }
    if (!versions.includes(pattern)) versions.push(pattern);
  }

  if (!Array.isArray(value.fields) || value.fields.length === 0) {
    return { ok: false, error: "A codec needs at least one field." };
  }
  const fields: CodecFieldSpec[] = [];
  const budget: FieldBudget = { count: 0 };
  const names = new Set<string>();
  const priorNames = new Set<string>();
  for (let index = 0; index < value.fields.length; index += 1) {
    const raw = value.fields[index];
    const label =
      isRecord(raw) && typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim()
        : `fields[${index}]`;
    const parsed = readFieldSpec(raw, label, 1, budget, {
      requireName: true,
      priorNames,
    });
    if (!parsed.ok) return parsed;
    const childName = parsed.field.name as string;
    if (names.has(childName)) {
      return { ok: false, error: `Duplicate top-level field name “${childName}”.` };
    }
    names.add(childName);
    priorNames.add(childName);
    fields.push(parsed.field);
  }

  return {
    ok: true,
    codec: {
      id,
      name,
      description,
      channels,
      states: statesResult.values as ProtocolState[],
      directions: directionsResult.values as PacketDirection[],
      versions,
      fields,
    },
  };
}

/**
 * Parse the outer manifest shape without validating individual codecs. Accepts
 * a `cheese-codecs@1` object, a raw JSON string, or a bare array of definitions.
 */
export function parseCodecManifestInput(value: unknown): CodecManifestParseResult {
  let data = value;
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (!trimmed) return { ok: false, message: "Paste a codec manifest or example first." };
    if (trimmed.length > MAX_CODEC_MANIFEST_JSON_LENGTH) {
      return {
        ok: false,
        message: `The codec manifest is too large (maximum ${MAX_CODEC_MANIFEST_JSON_LENGTH.toLocaleString("en-US")} characters).`,
      };
    }
    try {
      data = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        message: "That is not valid JSON. Paste a codec manifest in cheese-codecs@1 format.",
      };
    }
  }

  let entries: unknown;
  if (Array.isArray(data)) {
    entries = data;
  } else if (isRecord(data)) {
    if (data.format !== undefined && data.format !== CODEC_MANIFEST_FORMAT) {
      return {
        ok: false,
        message: `Unsupported codec manifest format “${String(data.format)}”. Expected ${CODEC_MANIFEST_FORMAT}.`,
      };
    }
    entries = data.codecs;
  } else {
    return {
      ok: false,
      message: `Expected a JSON object with "format": "${CODEC_MANIFEST_FORMAT}" and a "codecs" list.`,
    };
  }

  if (!Array.isArray(entries)) {
    return { ok: false, message: 'The manifest must contain a "codecs" list.' };
  }
  if (entries.length === 0) {
    return { ok: false, message: "The manifest does not contain any codecs." };
  }
  if (entries.length > MAX_CUSTOM_CODECS * 4) {
    return { ok: false, message: "The manifest contains too many entries." };
  }
  return { ok: true, entries };
}

function versionGlobMatches(pattern: string, version: string): boolean {
  const regex = compileGlobRegex(pattern);
  return regex ? regex.test(version) : pattern.toLowerCase() === version.toLowerCase();
}

/** Whether a Minecraft version matches a codec's version patterns (empty = all). */
export function codecMatchesVersion(version: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return true;
  return patterns.some((pattern) => versionGlobMatches(pattern, version));
}

/** Strip storage metadata for an exportable `cheese-codecs@1` definition. */
export function stripCodecForExport(codec: PayloadCodecDefinition): PayloadCodecDefinition {
  return {
    id: codec.id,
    name: codec.name,
    description: codec.description,
    channels: [...codec.channels],
    states: [...codec.states],
    directions: [...codec.directions],
    versions: [...codec.versions],
    fields: structuredClone(codec.fields),
  };
}
