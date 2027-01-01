import {
  BLOCK_COLORS,
  BLOCK_FAMILY_TABLES,
  BLOCK_NAMES,
  VERSION_FAMILIES,
} from "./blockPaletteData";

const UNKNOWN_STATE = 0xffff;
const decodedTables = new Map<string, Uint16Array>();

function readVarInt(bytes: Uint8Array, cursor: { offset: number }): number {
  let value = 0;
  let shift = 0;
  while (cursor.offset < bytes.length) {
    const byte = bytes[cursor.offset] ?? 0;
    cursor.offset += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value >>> 0;
    shift += 7;
    if (shift > 28) return value >>> 0;
  }
  return value >>> 0;
}

function decodeFamilyTable(encoded: string): Uint16Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const cursor = { offset: 0 };
  const stateCount = readVarInt(bytes, cursor);
  const rangeCount = readVarInt(bytes, cursor);
  const table = new Uint16Array(stateCount);
  table.fill(UNKNOWN_STATE);
  let previousEnd = -1;
  for (let index = 0; index < rangeCount; index += 1) {
    const gap = readVarInt(bytes, cursor);
    const length = readVarInt(bytes, cursor);
    const nameIndex = readVarInt(bytes, cursor);
    const start = previousEnd + 1 + gap;
    const end = Math.min(stateCount, start + length);
    if (start < end) table.fill(nameIndex, start, end);
    previousEnd = start + length - 1;
  }
  return table;
}

function familyKeyForVersion(version: string): string | null {
  const direct = VERSION_FAMILIES[version];
  if (direct) return direct;
  const cleaned = version.replace(/-.*$/, "");
  const cleanedFamily = VERSION_FAMILIES[cleaned];
  if (cleanedFamily) return cleanedFamily;
  const minor = /^(\d+\.\d+)/.exec(cleaned)?.[1];
  if (minor) {
    const exactMinor = VERSION_FAMILIES[minor];
    if (exactMinor) return exactMinor;
    const candidates = Object.keys(VERSION_FAMILIES).filter(
      (key) => key.startsWith(`${minor}.`) || key === minor,
    );
    if (candidates.length > 0) {
      return VERSION_FAMILIES[candidates[candidates.length - 1]!] ?? null;
    }
  }
  if (cleaned.startsWith("26.")) return VERSION_FAMILIES["26.1"] ?? null;
  return VERSION_FAMILIES["1.21.4"] ?? null;
}

function tableForVersion(version: string): Uint16Array | null {
  const familyKey = familyKeyForVersion(version);
  if (!familyKey) return null;
  const cached = decodedTables.get(familyKey);
  if (cached) return cached;
  const encoded = BLOCK_FAMILY_TABLES[familyKey];
  if (!encoded) return null;
  const decoded = decodeFamilyTable(encoded);
  decodedTables.set(familyKey, decoded);
  return decoded;
}

const AIR_BLOCK_NAMES = new Set([
  "air",
  "cave_air",
  "void_air",
  "barrier",
  "light",
  "structure_void",
]);

/** Canonical block name for a version-specific block state id, or null if unknown. */
export function blockNameForState(version: string, stateId: number): string | null {
  if (!Number.isFinite(stateId) || stateId < 0) return null;
  const table = tableForVersion(version);
  if (!table) return null;
  const index = Math.trunc(stateId);
  if (index >= table.length) return null;
  const nameIndex = table[index];
  if (nameIndex === undefined || nameIndex === UNKNOWN_STATE) return null;
  return BLOCK_NAMES[nameIndex] ?? null;
}

/** Whether a block name should be treated as empty space while scanning a chunk. */
export function isAirBlockName(name: string | null): boolean {
  return name === null || AIR_BLOCK_NAMES.has(name);
}

/** Representative RGB color (0xRRGGBB) for a canonical block name. */
export function blockColorForName(name: string): number {
  const index = BLOCK_NAMES.indexOf(name);
  if (index >= 0) return BLOCK_COLORS[index] ?? 0x888888;
  let hash = 2166136261;
  for (let position = 0; position < name.length; position += 1) {
    hash ^= name.charCodeAt(position);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) & 0x7f7f7f) | 0x404040;
}

export function blockColorForState(version: string, stateId: number): number {
  const name = blockNameForState(version, stateId);
  return name ? blockColorForName(name) : 0x888888;
}
