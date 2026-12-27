import type { CodecFieldType } from "@shared/codecs";
import { CODEC_COUNT_PREFIXES, MAX_CODEC_CASES, MAX_CODEC_DEPTH } from "@shared/codecs";
import type { SelectOption } from "@/renderer/components/ui/forms/select/Select";
import {
  type CodecDraftCase,
  type CodecDraftField,
  createDraftCase,
  createDraftField,
  isCompositeFieldType,
  nextCaseKey,
} from "./codecDraft";

export const FIELD_TYPE_OPTIONS: readonly SelectOption<CodecFieldType>[] = [
  { value: "u8", label: "u8", description: "Unsigned 8-bit integer", group: "Primitive" },
  { value: "i8", label: "i8", description: "Signed 8-bit integer", group: "Primitive" },
  { value: "u16", label: "u16", description: "Unsigned 16-bit integer", group: "Primitive" },
  { value: "i16", label: "i16", description: "Signed 16-bit integer", group: "Primitive" },
  { value: "u32", label: "u32", description: "Unsigned 32-bit integer", group: "Primitive" },
  { value: "i32", label: "i32", description: "Signed 32-bit integer", group: "Primitive" },
  {
    value: "u64",
    label: "u64",
    description: "Unsigned 64-bit integer (as text)",
    group: "Primitive",
  },
  {
    value: "i64",
    label: "i64",
    description: "Signed 64-bit integer (as text)",
    group: "Primitive",
  },
  { value: "f32", label: "f32", description: "32-bit float", group: "Primitive" },
  { value: "f64", label: "f64", description: "64-bit float", group: "Primitive" },
  { value: "bool", label: "bool", description: "Boolean byte (0 = false)", group: "Primitive" },
  { value: "varint", label: "varint", description: "Minecraft VarInt", group: "Primitive" },
  {
    value: "varlong",
    label: "varlong",
    description: "Minecraft VarLong (as text)",
    group: "Primitive",
  },
  { value: "uuid", label: "uuid", description: "16-byte UUID", group: "Primitive" },
  {
    value: "string",
    label: "string",
    description: "VarInt-length UTF-8 string",
    group: "Primitive",
  },
  {
    value: "cstring",
    label: "cstring",
    description: "NUL-terminated UTF-8 string",
    group: "Primitive",
  },
  {
    value: "utf",
    label: "utf",
    description: "Java writeUTF string (u16 length)",
    group: "Primitive",
  },
  {
    value: "bytes",
    label: "bytes",
    description: "Fixed or prefixed byte buffer",
    group: "Primitive",
  },
  { value: "rest", label: "rest", description: "All remaining bytes", group: "Primitive" },
  {
    value: "nulList",
    label: "nulList",
    description: "NUL-separated list to the end",
    group: "Primitive",
  },
  { value: "struct", label: "struct", description: "Ordered named sub-fields", group: "Composite" },
  { value: "array", label: "array", description: "Repeated item schema", group: "Composite" },
  {
    value: "optional",
    label: "optional",
    description: "Presence byte, then a value",
    group: "Composite",
  },
  {
    value: "switch",
    label: "switch",
    description: "Pick a schema by an earlier field",
    group: "Composite",
  },
];

export const ENDIAN_OPTIONS: readonly SelectOption<"be" | "le">[] = [
  { value: "be", label: "Big-endian", description: "Network order (default)" },
  { value: "le", label: "Little-endian", description: "Reversed byte order" },
];

export const COUNT_HINT = `Fixed number or prefix: ${CODEC_COUNT_PREFIXES.join(", ")}.`;

export function availableTypeOptions(
  named: boolean,
  depth: number,
): SelectOption<CodecFieldType>[] {
  const options = FIELD_TYPE_OPTIONS.filter((option) => {
    if (!named && option.value === "switch") return false;
    return !isCompositeFieldType(option.value) || depth < MAX_CODEC_DEPTH;
  });
  return [...options];
}

export function nextFieldName(fields: readonly CodecDraftField[]): string {
  const taken = new Set(
    fields.map((field) => field.name.trim().toLowerCase()).filter((name) => name.length > 0),
  );
  let index = fields.length + 1;
  while (taken.has(`field${index}`)) index += 1;
  return `field${index}`;
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/** Switch a field's type while initializing defaults required by composite types. */
export function changeFieldType(
  field: CodecDraftField,
  nextType: CodecFieldType,
  priorNames: readonly string[],
): CodecDraftField | null {
  if (nextType === field.type) return null;
  const next: CodecDraftField = { ...field, type: nextType };
  if (nextType === "bytes" && !next.count.trim()) next.count = "1";
  if (nextType === "array") {
    if (!next.count.trim()) next.count = "varint";
    if (!next.of) next.of = createDraftField("u8");
  }
  if (nextType === "optional" && !next.of) next.of = createDraftField("u8");
  if (nextType === "struct" && next.fields.length === 0) {
    next.fields = [createDraftField("u8", "value")];
  }
  if (nextType === "switch") {
    if (next.cases.length === 0) next.cases = [createDraftCase("0")];
    if (!next.on && priorNames.length > 0) next.on = priorNames[0]!;
  }
  return next;
}

export function buildSwitchOnOptions(
  priorNames: readonly string[],
  currentOn: string,
): SelectOption[] {
  const options: SelectOption[] = priorNames.map((name) => ({ value: name, label: name }));
  if (currentOn && !priorNames.includes(currentOn)) {
    options.push({
      value: currentOn,
      label: `${currentOn} (missing)`,
      description: "Not an earlier sibling field",
      disabled: true,
    });
  }
  return options;
}

export function replaceCaseAt(
  field: CodecDraftField,
  index: number,
  nextCase: CodecDraftCase,
): CodecDraftField {
  return {
    ...field,
    cases: field.cases.map((entry, entryIndex) => (entryIndex === index ? nextCase : entry)),
  };
}

export function removeCaseAt(field: CodecDraftField, index: number): CodecDraftField {
  return {
    ...field,
    cases: field.cases.filter((_, entryIndex) => entryIndex !== index),
  };
}

export function appendCase(field: CodecDraftField): CodecDraftField {
  if (field.cases.length >= MAX_CODEC_CASES) return field;
  return {
    ...field,
    cases: [...field.cases, createDraftCase(nextCaseKey(field.cases))],
  };
}

export function setSwitchDefault(field: CodecDraftField, checked: boolean): CodecDraftField {
  return {
    ...field,
    hasDefault: checked,
    defaultField: checked ? (field.defaultField ?? createDraftField("u8")) : field.defaultField,
  };
}
