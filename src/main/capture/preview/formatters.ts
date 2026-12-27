import type { PacketDetail, PacketPreview, PacketSummary } from "@shared/contracts/models";
import { toJsonSafe } from "./jsonSafe";

export { toJsonSafe } from "./jsonSafe";
export {
  formatRowPreview,
  formatRowPreviewHex,
  METADATA_ONLY_ROW_PREVIEW,
  ROW_PREVIEW_MAX_CHARS,
} from "./rowPreview";

export const PREVIEW_LIMIT_BYTES = 64 * 1024;

export const EMPTY_PACKET_PREVIEW: PacketPreview = {
  hexDump: "",
  rawHex: "",
  json: "",
  strings: "",
  hexTruncated: false,
  jsonTruncated: false,
  stringsTruncated: false,
};

const HEX_BYTES_PER_LINE = 16;

function stringifyJson(data: unknown): string {
  try {
    return JSON.stringify(toJsonSafe(data), null, 2) ?? "null";
  } catch (error) {
    return JSON.stringify(
      { error: "This packet could not be encoded as JSON.", detail: String(error) },
      null,
      2,
    );
  }
}

export function formatJson(
  data: unknown,
  limit = PREVIEW_LIMIT_BYTES,
): {
  text: string;
  truncated: boolean;
} {
  const serialized = stringifyJson(data);
  if (Buffer.byteLength(serialized, "utf8") <= limit) {
    return { text: serialized, truncated: false };
  }
  return { text: truncateUtf8(serialized, limit), truncated: true };
}

/** Complete, untruncated sanitised JSON for the on-demand tree renderer. */
export function formatFullJson(data: unknown): string {
  return stringifyJson(data);
}

function truncateUtf8(value: string, maxBytes: number): string {
  const buffer = Buffer.from(value, "utf8");
  if (buffer.length <= maxBytes) return value;

  let end = maxBytes;
  // Do not leave a dangling UTF-8 continuation byte at the cut.
  while (end > 0 && (buffer[end] ?? 0) >= 0x80 && (buffer[end] ?? 0) < 0xc0) {
    end -= 1;
  }
  return buffer.subarray(0, end).toString("utf8");
}

export function formatHexDump(
  raw: Buffer,
  limit = PREVIEW_LIMIT_BYTES,
): {
  text: string;
  truncated: boolean;
} {
  const end = Math.min(raw.length, limit);
  const lines: string[] = [];

  for (let offset = 0; offset < end; offset += HEX_BYTES_PER_LINE) {
    const row = raw.subarray(offset, Math.min(offset + HEX_BYTES_PER_LINE, end));
    const toColumns = (bytes: Buffer) =>
      Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
        .join(" ")
        .padEnd(23, " ");
    const left = toColumns(row.subarray(0, 8));
    const right = toColumns(row.subarray(8, 16));
    const ascii = Array.from(row, (byte) =>
      byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".",
    ).join("");
    lines.push(
      `${offset.toString(16).padStart(8, "0")}  ${left}  ${right}  |${ascii.padEnd(16, " ")}|`,
    );
  }

  return { text: lines.join("\n"), truncated: raw.length > end };
}

/** Complete, untruncated hex dump and raw bytes for the on-demand hex viewer. */
export function formatFullHex(raw: Buffer): {
  hexDump: string;
  rawHex: string;
  byteLength: number;
} {
  return {
    hexDump: formatHexDump(raw, raw.length).text,
    rawHex: raw.toString("hex"),
    byteLength: raw.length,
  };
}

export function formatStrings(
  raw: Buffer,
  limit = PREVIEW_LIMIT_BYTES,
): {
  text: string;
  truncated: boolean;
} {
  const end = Math.min(raw.length, limit);
  const characters: string[] = [];

  for (let index = 0; index < end; index += 1) {
    const byte = raw[index] ?? 0;
    characters.push(byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ".");
  }

  const wrapped: string[] = [];
  for (let index = 0; index < characters.length; index += 100) {
    wrapped.push(characters.slice(index, index + 100).join(""));
  }

  return { text: wrapped.join("\n"), truncated: raw.length > end };
}

export function buildPacketPreview(raw: Buffer, data: unknown): PacketPreview {
  const hex = formatHexDump(raw);
  const json = formatJson(data);
  const strings = formatStrings(raw);

  return {
    hexDump: hex.text,
    rawHex: raw.subarray(0, Math.min(raw.length, PREVIEW_LIMIT_BYTES)).toString("hex"),
    json: json.text,
    strings: strings.text,
    hexTruncated: hex.truncated,
    jsonTruncated: json.truncated,
    stringsTruncated: strings.truncated,
  };
}

export function buildPacketDetail(
  summary: PacketSummary,
  raw: Buffer,
  data: unknown,
): PacketDetail {
  return {
    ...summary,
    preview: buildPacketPreview(raw, data),
  };
}

export function formatPacketSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
