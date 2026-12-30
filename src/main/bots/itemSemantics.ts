import {
  parseTextComponent,
  runsToMotd,
  runsToPlainText,
  simplifyNbtValue,
} from "@shared/minecraft";

export interface RenderedText {
  text: string;
  motd: string;
}

export interface ItemSemanticFields {
  lore: string[];
  loreMotd: string[];
  customData: unknown;
  pdc: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeGet(record: Record<string, unknown>, key: string): unknown {
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

/** Render any Minecraft text component shape (json, legacy string, NBT tag) to plain + MOTD text. */
export function renderComponentText(value: unknown): RenderedText {
  if (value === null || value === undefined) return { text: "", motd: "" };
  try {
    const runs = parseTextComponent(value);
    const text = runsToPlainText(runs);
    const motd = runsToMotd(runs);
    return { text, motd: motd || text };
  } catch {
    const text = typeof value === "string" ? value : String(value);
    return { text, motd: text };
  }
}

function simplify(value: unknown): unknown {
  try {
    return simplifyNbtValue(value);
  } catch {
    return value;
  }
}

function componentDataFromItem(record: Record<string, unknown>): {
  customData: unknown;
  loreRaw: unknown[];
} {
  const componentMap = safeGet(record, "componentMap");
  const components = safeGet(record, "components");
  let customData: unknown;
  let loreRaw: unknown[] = [];

  if (componentMap instanceof Map) {
    const custom = componentMap.get("custom_data") as { data?: unknown } | undefined;
    if (custom?.data !== undefined) customData = simplify(custom.data);
    const lore = componentMap.get("lore") as { data?: unknown } | undefined;
    if (Array.isArray(lore?.data)) loreRaw = lore.data;
  }
  if (Array.isArray(components)) {
    for (const entry of components) {
      if (!isRecord(entry)) continue;
      if (entry.type === "custom_data" && customData === undefined) {
        customData = simplify(entry.data);
      }
      if (entry.type === "lore" && loreRaw.length === 0 && Array.isArray(entry.data)) {
        loreRaw = entry.data;
      }
    }
  }

  const nbt = safeGet(record, "nbt");
  const nbtSimplified = nbt ? simplify(nbt) : null;
  if (customData === undefined && isRecord(nbtSimplified)) {
    if (nbtSimplified.custom_data !== undefined) {
      customData = simplify(nbtSimplified.custom_data);
    } else if (
      nbtSimplified.PublicBukkitValues !== undefined ||
      nbtSimplified.BukkitValues !== undefined
    ) {
      customData = nbtSimplified;
    }
  }
  if (loreRaw.length === 0 && isRecord(nbtSimplified)) {
    const display = isRecord(nbtSimplified.display) ? nbtSimplified.display : null;
    if (Array.isArray(display?.Lore)) loreRaw = display.Lore;
  }
  const directLore = safeGet(record, "customLore") ?? safeGet(record, "lore");
  if (loreRaw.length === 0 && Array.isArray(directLore)) loreRaw = directLore;
  if (customData === undefined) {
    const directCustom = safeGet(record, "customData") ?? safeGet(record, "custom_data");
    if (directCustom !== undefined) customData = simplify(directCustom);
  }
  if (customData === undefined) {
    const directPdc = safeGet(record, "pdc");
    if (directPdc !== undefined) customData = simplify(directPdc);
  }

  return { customData: customData ?? null, loreRaw };
}

function loreLines(loreRaw: readonly unknown[]): { lore: string[]; loreMotd: string[] } {
  const lore: string[] = [];
  const loreMotd: string[] = [];
  for (const entry of loreRaw) {
    const rendered = renderComponentText(entry);
    if (!rendered.text && !rendered.motd) continue;
    lore.push(rendered.text);
    loreMotd.push(rendered.motd);
  }
  return { lore, loreMotd };
}

export function extractItemSemanticFields(record: Record<string, unknown>): ItemSemanticFields {
  const { customData, loreRaw } = componentDataFromItem(record);
  const { lore, loreMotd } = loreLines(loreRaw);
  let pdc: unknown = null;
  const directPdc = safeGet(record, "pdc");
  if (directPdc !== undefined) {
    pdc = simplify(directPdc);
  } else if (isRecord(customData)) {
    pdc = customData.pdc ?? customData.persistentData ?? customData;
  }
  return { lore, loreMotd, customData, pdc };
}

export function flattenSearchText(value: unknown, depth = 0): string {
  if (depth > 8 || value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) {
    return value.map((entry) => flattenSearchText(entry, depth + 1)).join("\n");
  }
  if (isRecord(value)) {
    return Object.entries(value)
      .map(([key, entry]) => `${key}:${flattenSearchText(entry, depth + 1)}`)
      .join("\n");
  }
  return "";
}

export function hasNestedKey(value: unknown, needle: string, depth = 0): boolean {
  if (depth > 8 || value === null || value === undefined) return false;
  const normalized = needle.trim().toLowerCase();
  if (!normalized) return true;
  if (typeof value === "string") return value.toLowerCase().includes(normalized);
  if (Array.isArray(value)) return value.some((entry) => hasNestedKey(entry, needle, depth + 1));
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (key.toLowerCase().includes(normalized)) return true;
      if (hasNestedKey(entry, needle, depth + 1)) return true;
    }
  }
  return false;
}
