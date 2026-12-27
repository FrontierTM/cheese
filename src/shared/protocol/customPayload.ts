/**
 * Custom-payload packet naming helpers shared by the proxy, capture, search,
 * and UI. Payload-bearing packets keep their base name and append the channel
 * identifier after `|`, for example `custom_payload|minecraft:brand` and
 * `login_plugin_request|velocity:player_info`.
 */
import { isRecord } from "@shared/validation/guards";

/** Packet names whose payload begins with a channel identifier. */
export const CUSTOM_PAYLOAD_BASE_NAMES = ["custom_payload", "login_plugin_request"] as const;

export const PAYLOAD_NAME_SEPARATOR = "|";
export const MAX_PAYLOAD_IDENTIFIER_LENGTH = 160;

function isBasePayloadPacketName(name: string): boolean {
  return (CUSTOM_PAYLOAD_BASE_NAMES as readonly string[]).includes(name);
}

/** True for a payload-bearing base name or an already-enriched packet name. */
export function isCustomPayloadPacketName(name: string): boolean {
  return splitPayloadPacketName(name).identifier !== null || isBasePayloadPacketName(name);
}

/** Split `custom_payload|minecraft:brand` into its base name and identifier. */
export function splitPayloadPacketName(name: string): {
  baseName: string;
  identifier: string | null;
} {
  if (isBasePayloadPacketName(name)) return { baseName: name, identifier: null };
  for (const base of CUSTOM_PAYLOAD_BASE_NAMES) {
    const prefix = `${base}${PAYLOAD_NAME_SEPARATOR}`;
    if (name.startsWith(prefix)) {
      const identifier = name.slice(prefix.length);
      return { baseName: base, identifier: identifier || null };
    }
  }
  return { baseName: name, identifier: null };
}

/** Base packet name without the `|identifier` suffix (non-payload names unchanged). */
export function payloadBasePacketName(name: string): string {
  return splitPayloadPacketName(name).baseName;
}

/** Identifier encoded in an enriched packet name, if any. */
export function payloadIdentifierFromName(name: string): string | null {
  return splitPayloadPacketName(name).identifier;
}

/** Clean a channel identifier for display, names, and summaries. */
export function sanitizePayloadIdentifier(raw: string): string | null {
  let cleaned = "";
  for (const char of raw) {
    const code = char.codePointAt(0) ?? 0;
    cleaned += code < 0x20 || code === 0x7f ? " " : char;
  }
  cleaned = cleaned.trim();
  if (!cleaned) return null;
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_PAYLOAD_IDENTIFIER_LENGTH) return cleaned;
  return `${characters.slice(0, MAX_PAYLOAD_IDENTIFIER_LENGTH - 1).join("")}…`;
}

/** Read the decoded channel identifier (`channel`, or `identifier` as a fallback). */
export function customPayloadChannel(data: unknown): string | null {
  if (!isRecord(data)) return null;
  const raw =
    typeof data.channel === "string"
      ? data.channel
      : typeof data.identifier === "string"
        ? data.identifier
        : null;
  return raw === null ? null : sanitizePayloadIdentifier(raw);
}

/**
 * Enrich a custom payload packet name with its channel:
 * `custom_payload` → `custom_payload|minecraft:brand`. Non-payload names and
 * payloads without a usable channel stay unchanged (existing suffixes are
 * stripped first so this is idempotent).
 */
export function formatCustomPayloadPacketName(baseName: string, data: unknown): string {
  const { baseName: base, identifier } = splitPayloadPacketName(baseName);
  if (!isBasePayloadPacketName(base)) return baseName;
  const channel = customPayloadChannel(data);
  if (!channel) return base;
  if (identifier === channel) return baseName;
  return `${base}${PAYLOAD_NAME_SEPARATOR}${channel}`;
}

/** Raw body bytes from NMP's decoded payload object (`{ channel, data }`). */
export function customPayloadBytes(data: unknown): Uint8Array | null {
  if (!isRecord(data)) return null;
  const body = data.data;
  if (body instanceof Uint8Array) return body;
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  return null;
}
