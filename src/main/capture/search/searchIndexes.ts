import type {
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";

export interface SearchablePacket {
  id: number;
  sessionId: number;
  direction: PacketDirection;
  state: ProtocolState;
  version: string;
  packetId: number;
  name: string;
  channel?: string;
  codec?: PacketCodecSummary;
  provenance: PacketProvenance;
  validity?: PacketValidity;
  diagnostic?: string;
  length: number;
  timestamp: number;
  /** True when captured at the metadata-only detail level; no payload is stored. */
  metadataOnly?: boolean;
  raw: Buffer;
  data: unknown;
}

export interface JsonLeafIndex {
  path: (string | number)[];
  part: "key" | "value";
  text: string;
  order: number;
}

interface PacketIndex {
  stringsText?: string;
  jsonLeaves?: JsonLeafIndex[];
  rawLatin1?: string;
}

/** Lazily built per-packet search indexes, released with the packet object. */
const packetIndexes = new WeakMap<object, PacketIndex>();

function indexFor(packet: SearchablePacket): PacketIndex {
  let index = packetIndexes.get(packet);
  if (!index) {
    index = {};
    packetIndexes.set(packet, index);
  }
  return index;
}

/** Printable-byte view identical to what the Strings tab shows (before wrapping). */
export function buildStringsText(raw: Uint8Array): string {
  const CHUNK = 8192;
  const parts: string[] = [];
  for (let offset = 0; offset < raw.length; offset += CHUNK) {
    const end = Math.min(raw.length, offset + CHUNK);
    const codes = new Array<number>(end - offset);
    for (let index = offset; index < end; index += 1) {
      const byte = raw[index] ?? 0;
      codes[index - offset] = byte >= 0x20 && byte <= 0x7e ? byte : 0x2e;
    }
    parts.push(String.fromCharCode(...codes));
  }
  return parts.join("");
}

export function getStringsText(packet: SearchablePacket): string {
  const index = indexFor(packet);
  if (index.stringsText === undefined) index.stringsText = buildStringsText(packet.raw);
  return index.stringsText;
}

export function getRawLatin1(packet: SearchablePacket): string {
  const index = indexFor(packet);
  if (index.rawLatin1 === undefined) index.rawLatin1 = packet.raw.toString("latin1");
  return index.rawLatin1;
}

function displayScalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  return String(value);
}

function collectJsonLeaves(value: unknown, path: (string | number)[], out: JsonLeafIndex[]): void {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const entry: unknown = value[index];
      const childPath = [...path, index];
      if (entry !== null && typeof entry === "object") {
        collectJsonLeaves(entry, childPath, out);
      } else {
        out.push({ path: childPath, part: "value", text: displayScalar(entry), order: out.length });
      }
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const childPath = [...path, key];
      out.push({ path: childPath, part: "key", text: key, order: out.length });
      if (entry !== null && typeof entry === "object") {
        collectJsonLeaves(entry, childPath, out);
      } else {
        out.push({ path: childPath, part: "value", text: displayScalar(entry), order: out.length });
      }
    }
    return;
  }
  out.push({ path: [...path], part: "value", text: displayScalar(value), order: out.length });
}

/** Flatten the sanitised decoded value into key/value text leaves (exported for tests). */
export function buildJsonSearchLeaves(value: unknown): JsonLeafIndex[] {
  const leaves: JsonLeafIndex[] = [];
  try {
    collectJsonLeaves(toJsonSafe(value), [], leaves);
  } catch {
    // A value that cannot be sanitised contributes no searchable JSON leaves.
  }
  return leaves;
}

export function getJsonLeaves(packet: SearchablePacket): JsonLeafIndex[] {
  const index = indexFor(packet);
  if (index.jsonLeaves === undefined) index.jsonLeaves = buildJsonSearchLeaves(packet.data);
  return index.jsonLeaves;
}
