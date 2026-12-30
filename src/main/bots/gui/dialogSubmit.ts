import { simplifyNbtValue } from "@shared/minecraft";

type NbtTag = { type: string; value?: unknown; name?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNbtTag(value: unknown): value is NbtTag {
  if (!isRecord(value)) return false;
  return (
    typeof value.type === "string" &&
    [
      "end",
      "byte",
      "short",
      "int",
      "long",
      "float",
      "double",
      "byteArray",
      "string",
      "list",
      "compound",
      "intArray",
      "longArray",
    ].includes(value.type) &&
    "value" in value
  );
}

function toNbtTag(value: unknown): NbtTag {
  if (isNbtTag(value)) return value;
  if (typeof value === "boolean") return { type: "byte", value: value ? 1 : 0 };
  if (typeof value === "string") return { type: "string", value };
  if (typeof value === "bigint") return { type: "long", value };
  if (typeof value === "number") {
    return Number.isInteger(value) ? { type: "int", value } : { type: "double", value };
  }
  if (Array.isArray(value)) {
    const tags = value.map((entry) => toNbtTag(entry));
    if (tags.length === 0) return { type: "list", value: { type: "end", value: [] } };
    const elementType = tags[0]?.type ?? "end";
    if (elementType === "compound") {
      return {
        type: "list",
        value: {
          type: "compound",
          value: tags.map((tag) => (isRecord(tag.value) ? tag.value : {})),
        },
      };
    }
    return {
      type: "list",
      value: {
        type: elementType,
        value: tags.map((tag) => tag.value),
      },
    };
  }
  if (isRecord(value)) {
    const fields: Record<string, NbtTag> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      fields[key] = toNbtTag(entry);
    }
    return { type: "compound", name: "", value: fields };
  }
  return { type: "string", value: String(value ?? "") };
}

export function buildDialogClickPacket(input: {
  actionId: string;
  inputs?: Record<string, unknown>;
  payload?: unknown;
}): { name: "custom_click_action"; data: { id: string; nbt: NbtTag | null } } {
  const simplifiedPayload =
    input.payload !== undefined ? simplifyNbtValue(input.payload) : undefined;
  let merged: unknown = simplifiedPayload;
  const inputs = input.inputs;
  if (inputs && Object.keys(inputs).length > 0) {
    const base = isRecord(simplifiedPayload) ? simplifiedPayload : {};
    merged = { ...base, ...inputs };
  }
  return {
    name: "custom_click_action",
    data: {
      id: input.actionId,
      nbt: merged === undefined || merged === null ? null : toNbtTag(merged),
    },
  };
}
