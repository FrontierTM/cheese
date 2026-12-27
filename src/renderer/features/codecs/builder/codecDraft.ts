import {
  CODEC_MANIFEST_FORMAT,
  type CodecCount,
  type CodecFieldSpec,
  type CodecFieldType,
  type PayloadCodecDefinition,
  stripCodecForExport,
} from "@shared/codecs";
import type { PacketDirection, ProtocolState } from "@shared/contracts/models";

/** Editable draft of a switch case; `id` is a stable React key, `key` is the decoded value. */
export interface CodecDraftCase {
  id: string;
  key: string;
  value: CodecDraftField;
}

/** Editable form state for one field or nested value schema. */
export interface CodecDraftField {
  key: string;
  name: string;
  type: CodecFieldType;
  endian: "be" | "le";
  /** Raw count text: a non-negative integer or a count prefix such as `varint`. */
  count: string;
  of: CodecDraftField | null;
  fields: CodecDraftField[];
  on: string;
  cases: CodecDraftCase[];
  hasDefault: boolean;
  defaultField: CodecDraftField | null;
}

export interface CodecDraft {
  id: string;
  name: string;
  description: string;
  channelsText: string;
  states: ProtocolState[];
  directions: PacketDirection[];
  versionsText: string;
  fields: CodecDraftField[];
}

export const CODEC_STATE_OPTIONS: readonly { value: ProtocolState; label: string }[] = [
  { value: "handshaking", label: "Handshake" },
  { value: "status", label: "Status" },
  { value: "login", label: "Login" },
  { value: "configuration", label: "Configuration" },
  { value: "play", label: "Play" },
];

export const CODEC_DIRECTION_OPTIONS: readonly {
  value: PacketDirection;
  label: string;
  description: string;
}[] = [
  { value: "incoming", label: "Incoming", description: "Server → Client" },
  { value: "outgoing", label: "Outgoing", description: "Client → Server" },
];

const COMPOSITE_TYPES: readonly CodecFieldType[] = ["array", "struct", "optional", "switch"];

/** Field types whose byte order affects decoding (and is therefore shown in the editor). */
const ENDIAN_FIELD_TYPES: ReadonlySet<CodecFieldType> = new Set([
  "u16",
  "i16",
  "u32",
  "i32",
  "u64",
  "i64",
  "f32",
  "f64",
  "bytes",
  "array",
]);

let draftKeySeq = 0;

function nextDraftKey(prefix: "field" | "case"): string {
  draftKeySeq += 1;
  return `${prefix}-${draftKeySeq}`;
}

export function isCompositeFieldType(type: CodecFieldType): boolean {
  return COMPOSITE_TYPES.includes(type);
}

export function fieldSupportsEndian(type: CodecFieldType): boolean {
  return ENDIAN_FIELD_TYPES.has(type);
}

/** Count every field and nested schema against the codec field budget. */
export function countDraftFields(fields: readonly CodecDraftField[]): number {
  let count = 0;
  for (const field of fields) {
    count += 1;
    if (field.of) count += countDraftFields([field.of]);
    if (field.fields.length > 0) count += countDraftFields(field.fields);
    for (const entry of field.cases) count += countDraftFields([entry.value]);
    if (field.hasDefault && field.defaultField) count += countDraftFields([field.defaultField]);
  }
  return count;
}

function defaultCountFor(type: CodecFieldType): string {
  if (type === "bytes") return "1";
  if (type === "array") return "varint";
  return "";
}

export function createDraftField(type: CodecFieldType = "u8", name = ""): CodecDraftField {
  return {
    key: nextDraftKey("field"),
    name,
    type,
    endian: "be",
    count: defaultCountFor(type),
    of: type === "array" || type === "optional" ? createDraftField("u8") : null,
    fields: type === "struct" ? [createDraftField("u8", "value")] : [],
    on: "",
    cases: type === "switch" ? [createDraftCase("0")] : [],
    hasDefault: false,
    defaultField: null,
  };
}

export function createDraftCase(valueKey: string, type: CodecFieldType = "u8"): CodecDraftCase {
  return {
    id: nextDraftKey("case"),
    key: valueKey,
    value: createDraftField(type),
  };
}

export function createEmptyCodecDraft(): CodecDraft {
  return {
    id: "",
    name: "",
    description: "",
    channelsText: "",
    states: [],
    directions: [],
    versionsText: "",
    fields: [createDraftField("u8", "value")],
  };
}

function fieldToDraft(field: CodecFieldSpec): CodecDraftField {
  const type = field.type;
  return {
    key: nextDraftKey("field"),
    name: field.name ?? "",
    type,
    endian: field.endian === "le" ? "le" : "be",
    count: field.count !== undefined ? String(field.count) : defaultCountFor(type),
    of:
      field.of !== undefined
        ? fieldToDraft(field.of)
        : type === "array" || type === "optional"
          ? createDraftField("u8")
          : null,
    fields: (field.fields ?? []).map(fieldToDraft),
    on: field.on ?? "",
    cases: Object.entries(field.cases ?? {}).map(([key, value]) => ({
      id: nextDraftKey("case"),
      key,
      value: fieldToDraft(value),
    })),
    hasDefault: field.default !== undefined && field.default !== null,
    defaultField: field.default ? fieldToDraft(field.default) : null,
  };
}

export function draftFromCodec(codec: PayloadCodecDefinition): CodecDraft {
  return {
    id: codec.id,
    name: codec.name,
    description: codec.description,
    channelsText: codec.channels.join(", "),
    states: [...codec.states],
    directions: [...codec.directions],
    versionsText: codec.versions.join(", "),
    fields: codec.fields.map(fieldToDraft),
  };
}

/** Split comma/newline separated text into trimmed, non-empty entries. */
export function splitDraftList(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** Numeric text becomes a fixed count; anything else is passed through for validation. */
export function parseCountText(text: string): CodecCount {
  const trimmed = text.trim();
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed as CodecCount;
}

export function draftFieldToSpec(field: CodecDraftField, named: boolean): CodecFieldSpec {
  const spec: CodecFieldSpec = {
    ...(named ? { name: field.name.trim() } : {}),
    type: field.type,
  };
  if (fieldSupportsEndian(field.type) && field.endian === "le") {
    spec.endian = "le";
  }

  switch (field.type) {
    case "bytes":
      spec.count = parseCountText(field.count);
      return spec;
    case "array":
      spec.count = parseCountText(field.count);
      spec.of = field.of ? draftFieldToSpec(field.of, false) : { type: "u8" };
      return spec;
    case "optional":
      spec.of = field.of ? draftFieldToSpec(field.of, false) : { type: "u8" };
      return spec;
    case "struct":
      spec.fields = field.fields.map((child) => draftFieldToSpec(child, true));
      return spec;
    case "switch": {
      spec.on = field.on.trim();
      const cases: Record<string, CodecFieldSpec> = {};
      for (const entry of field.cases) {
        cases[entry.key] = draftFieldToSpec(entry.value, false);
      }
      spec.cases = cases;
      if (field.hasDefault && field.defaultField) {
        spec.default = draftFieldToSpec(field.defaultField, false);
      }
      return spec;
    }
    default:
      return spec;
  }
}

/** Build a raw codec definition from the draft; callers validate it with `readCodecDefinition`. */
export function draftToDefinition(draft: CodecDraft): PayloadCodecDefinition {
  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    description: draft.description.trim(),
    channels: splitDraftList(draft.channelsText),
    states: [...draft.states],
    directions: [...draft.directions],
    versions: splitDraftList(draft.versionsText),
    fields: draft.fields.map((field) => draftFieldToSpec(field, true)),
  };
}

/** `cheese-codecs@1` manifest JSON for the preview panel. */
export function draftToManifestJson(draft: CodecDraft): string {
  return `${JSON.stringify(
    {
      format: CODEC_MANIFEST_FORMAT,
      codecs: [stripCodecForExport(draftToDefinition(draft))],
    },
    null,
    2,
  )}\n`;
}

/** Toggle an entry in a checkbox list while preserving the option order. */
export function toggleOrderedValue<T>(current: readonly T[], value: T, options: readonly T[]): T[] {
  const selected = new Set(current);
  if (selected.has(value)) selected.delete(value);
  else selected.add(value);
  return options.filter((option) => selected.has(option));
}

/** Names of named sibling fields declared before each index (for `switch.on`). */
export function priorSiblingNames(fields: readonly CodecDraftField[]): string[][] {
  const result: string[][] = [];
  let seen: string[] = [];
  for (const field of fields) {
    result.push(seen);
    const name = field.name.trim();
    if (name) seen = [...seen, name];
  }
  return result;
}

/** Next unused numeric switch case key ("0", "1", …). */
export function nextCaseKey(cases: readonly CodecDraftCase[]): string {
  const taken = new Set(cases.map((entry) => entry.key));
  let index = 0;
  while (taken.has(String(index))) index += 1;
  return String(index);
}
