import {
  type CodecCatalogEntry,
  type CustomPayloadDecodeInput,
  type CustomPayloadDecodeOutcome,
  type CustomPayloadDecoder,
  codecMatchesVersion,
  type PayloadCodecDefinition,
  readCodecDefinition,
  type StoredCustomCodec,
} from "@shared/codecs";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { decodeCodecFields } from "./decoder";

/** Built-in codecs use the same declarative schema as user manifests. */
export const BUILTIN_CODECS: readonly PayloadCodecDefinition[] = [
  {
    id: "builtin:minecraft-brand",
    name: "Minecraft brand",
    description: "Server or client brand string sent on minecraft:brand.",
    channels: ["minecraft:brand"],
    states: [],
    directions: [],
    versions: [],
    fields: [{ name: "brand", type: "string" }],
  },
  {
    id: "builtin:minecraft-register",
    name: "Register channels",
    description: "Legacy/modern minecraft:register channel list (NUL-separated identifiers).",
    channels: ["minecraft:register", "REGISTER"],
    states: [],
    directions: [],
    versions: [],
    fields: [{ name: "channels", type: "nulList" }],
  },
  {
    id: "builtin:minecraft-unregister",
    name: "Unregister channels",
    description: "Legacy/modern minecraft:unregister channel list (NUL-separated identifiers).",
    channels: ["minecraft:unregister", "UNREGISTER"],
    states: [],
    directions: [],
    versions: [],
    fields: [{ name: "channels", type: "nulList" }],
  },
  {
    id: "builtin:velocity-player-info",
    name: "Velocity player info",
    description:
      "Velocity modern-forwarding login payload: forwarding version byte followed by the forwarding body.",
    channels: ["velocity:player_info"],
    states: ["login"],
    directions: [],
    versions: [],
    fields: [
      { name: "version", type: "u8" },
      { name: "body", type: "rest" },
    ],
  },
] as const;

const BUILTIN_COPY: PayloadCodecDefinition[] = BUILTIN_CODECS.map((codec) => {
  const parsed = readCodecDefinition({ ...codec, id: codec.id.replace("builtin:", "seed:") });
  if (!parsed.ok) throw new Error(`Invalid built-in codec ${codec.id}: ${parsed.error}`);
  return { ...parsed.codec, id: codec.id };
});

const BUILTIN_IDS = new Set(BUILTIN_COPY.map((codec) => codec.id.toLowerCase()));

export function isBuiltinCodecId(id: string): boolean {
  return BUILTIN_IDS.has(id.toLowerCase());
}

function channelMatches(codecChannel: string, payloadChannel: string): boolean {
  return (
    codecChannel === payloadChannel || codecChannel.toLowerCase() === payloadChannel.toLowerCase()
  );
}

function matchesContext(codec: PayloadCodecDefinition, input: CustomPayloadDecodeInput): boolean {
  if (!codec.channels.some((channel) => channelMatches(channel, input.channel))) return false;
  if (codec.states.length > 0 && !codec.states.includes(input.state)) return false;
  if (codec.directions.length > 0 && !codec.directions.includes(input.direction)) return false;
  return codecMatchesVersion(input.version, codec.versions);
}

function truncateError(message: string, limit = 240): string {
  const singleLine = message.replace(/\s+/g, " ").trim();
  return singleLine.length > limit ? `${singleLine.slice(0, limit - 1)}…` : singleLine;
}

function decodeWithDefinition(
  codec: PayloadCodecDefinition,
  source: "builtin" | "custom",
  input: CustomPayloadDecodeInput,
): CustomPayloadDecodeOutcome {
  const result = decodeCodecFields(codec.fields, input.data);
  if (result.ok) {
    return {
      codec: {
        id: codec.id,
        label: codec.name,
        source,
        status: "ok",
      },
      decoded: result.value,
      consumedBytes: result.consumed,
      remainingBytes: result.remaining,
    };
  }
  return {
    codec: {
      id: codec.id,
      label: codec.name,
      source,
      status: "error",
      error: truncateError(result.error),
    },
  };
}

/**
 * Resolves payload codecs for one Cheese process. Custom codecs take priority
 * over built-ins for the same channel and can be enabled/disabled live.
 */
export class CodecService {
  private custom: PayloadCodecDefinition[] = [];
  private customRecords: StoredCustomCodec[] = [];

  constructor(options: { custom?: readonly StoredCustomCodec[] } = {}) {
    this.setCustom(options.custom ?? []);
  }

  setCustom(records: readonly StoredCustomCodec[]): void {
    this.customRecords = [...records];
    this.custom = records
      .filter((record) => record.enabled)
      .map((record) => {
        const parsed = readCodecDefinition(record);
        if (!parsed.ok) return null;
        // Custom ids cannot collide with built-ins (AppService enforces this on import).
        if (isBuiltinCodecId(parsed.codec.id)) return null;
        return parsed.codec;
      })
      .filter((codec): codec is PayloadCodecDefinition => codec !== null);
  }

  catalog(): CodecCatalogEntry[] {
    const entries: CodecCatalogEntry[] = BUILTIN_COPY.map((codec) => ({
      ...structuredClone(codec),
      source: "builtin",
      builtin: true,
      enabled: true,
    }));
    for (const record of this.customRecords) {
      const parsed = readCodecDefinition(record);
      if (!parsed.ok) continue;
      entries.push({
        ...structuredClone(parsed.codec),
        source: "custom",
        builtin: false,
        enabled: record.enabled,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
    }
    return entries;
  }

  findCodec(input: CustomPayloadDecodeInput): {
    codec: PayloadCodecDefinition;
    source: "builtin" | "custom";
  } | null {
    for (const codec of this.custom) {
      if (matchesContext(codec, input)) return { codec, source: "custom" };
    }
    for (const codec of BUILTIN_COPY) {
      if (matchesContext(codec, input)) return { codec, source: "builtin" };
    }
    return null;
  }

  decode(input: CustomPayloadDecodeInput): CustomPayloadDecodeOutcome | null {
    const match = this.findCodec(input);
    if (!match) return null;
    try {
      return decodeWithDefinition(match.codec, match.source, input);
    } catch (error) {
      return {
        codec: {
          id: match.codec.id,
          label: match.codec.name,
          source: match.source,
          status: "error",
          error: truncateError(error instanceof Error ? error.message : String(error)),
        },
      };
    }
  }
}

const defaultService = new CodecService();

/** Decode using built-in codecs only (used when no AppService registry is wired). */
export const decodeWithBuiltinCodecs: CustomPayloadDecoder = (input) => {
  const normalized: CustomPayloadDecodeInput = {
    ...input,
    packetName: payloadBasePacketName(input.packetName),
  };
  return defaultService.decode(normalized);
};
