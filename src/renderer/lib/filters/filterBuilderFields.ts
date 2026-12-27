/* ------------------------------------------------------------------ */
/* Visual filter builder field metadata and row model                  */
/* ------------------------------------------------------------------ */

export type FilterBuilderField =
  | "text"
  | "packet"
  | "channel"
  | "id"
  | "dir"
  | "state"
  | "origin"
  | "session"
  | "version"
  | "size"
  | "strings"
  | "json"
  | "hex";

export interface FilterBuilderFieldMeta {
  value: FilterBuilderField;
  label: string;
  placeholder: string;
  input: "text" | "dir" | "state" | "origin" | "size" | "hex";
  modes: ReadonlyArray<{ value: string; label: string }>;
}

export const BUILDER_FIELDS: readonly FilterBuilderFieldMeta[] = [
  {
    value: "text",
    label: "Any text (metadata)",
    placeholder: "map_chunk, 0x27, play…",
    input: "text",
    modes: [
      { value: "contains", label: "contains" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "packet",
    label: "Packet name",
    placeholder: "map_chunk or chunk_*",
    input: "text",
    modes: [
      { value: "value", label: "is" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "channel",
    label: "Payload channel",
    placeholder: "minecraft:brand or mymod:*",
    input: "text",
    modes: [
      { value: "value", label: "is" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "id",
    label: "Packet ID",
    placeholder: "0x27 or 0x00..0x10",
    input: "text",
    modes: [{ value: "value", label: "is" }],
  },
  {
    value: "dir",
    label: "Direction",
    placeholder: "",
    input: "dir",
    modes: [{ value: "value", label: "is" }],
  },
  {
    value: "state",
    label: "Protocol state",
    placeholder: "",
    input: "state",
    modes: [{ value: "value", label: "is" }],
  },
  {
    value: "origin",
    label: "Packet origin",
    placeholder: "",
    input: "origin",
    modes: [{ value: "value", label: "is" }],
  },
  {
    value: "session",
    label: "Session",
    placeholder: "3 or 1..4",
    input: "text",
    modes: [{ value: "value", label: "is" }],
  },
  {
    value: "version",
    label: "Version",
    placeholder: "1.20.4 or 1.20.*",
    input: "text",
    modes: [
      { value: "value", label: "is" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "size",
    label: "Payload size",
    placeholder: "1kb",
    input: "size",
    modes: [
      { value: ">", label: ">" },
      { value: ">=", label: "≥" },
      { value: "<", label: "<" },
      { value: "<=", label: "≤" },
      { value: "range", label: "between" },
      { value: "exact", label: "is" },
    ],
  },
  {
    value: "strings",
    label: "Strings content",
    placeholder: "Welcome",
    input: "text",
    modes: [
      { value: "contains", label: "contains" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "json",
    label: "JSON key/value",
    placeholder: "health",
    input: "text",
    modes: [
      { value: "contains", label: "contains" },
      { value: "regex", label: "matches /regex/" },
    ],
  },
  {
    value: "hex",
    label: "Hex bytes",
    placeholder: "1a 02 ?? ff",
    input: "hex",
    modes: [
      { value: "bytes", label: "bytes + wildcards" },
      { value: "text", label: "text bytes" },
      { value: "regex", label: "regex over bytes" },
    ],
  },
];

export function builderFieldMeta(field: FilterBuilderField): FilterBuilderFieldMeta {
  return BUILDER_FIELDS.find((entry) => entry.value === field) ?? BUILDER_FIELDS[0]!;
}

export interface FilterBuilderRow {
  id: string;
  field: FilterBuilderField;
  negate: boolean;
  mode: string;
  value: string;
  value2: string;
}

export type FilterBuilderJoin = "all" | "any";

let builderRowSeq = 0;

export function nextBuilderRowId(): string {
  builderRowSeq += 1;
  return `row-${builderRowSeq}`;
}

export function createBuilderRow(field: FilterBuilderField = "text"): FilterBuilderRow {
  const meta = builderFieldMeta(field);
  return {
    id: nextBuilderRowId(),
    field,
    negate: false,
    mode: meta.modes[0]?.value ?? "value",
    value: "",
    value2: "",
  };
}
