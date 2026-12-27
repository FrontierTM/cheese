import type { PacketCodecSummary, PacketDirection, ProtocolState } from "@shared/contracts/models";

/**
 * Declarative payload codec manifests (`cheese-codecs@1`).
 *
 * A codec describes how to decode the body of a custom payload for one or more
 * channel identifiers. The schema is data-only: Cheese never evaluates user
 * JavaScript, and the main-process decoder is bounded, synchronous, and cannot
 * allocate unbounded arrays or strings. Built-in codecs use the same schema.
 */

export const CODEC_MANIFEST_FORMAT = "cheese-codecs@1";
export const MAX_CODEC_MANIFEST_JSON_LENGTH = 1_000_000;
export const MAX_CUSTOM_CODECS = 100;
export const MAX_CODEC_CHANNELS = 16;
export const MAX_CODEC_FIELDS = 128;
export const MAX_CODEC_DEPTH = 6;
export const MAX_CODEC_CASES = 64;
export const MAX_CODEC_ARRAY_ITEMS = 4096;
export const MAX_CODEC_BYTES = 4 * 1024 * 1024;
export const MAX_CODEC_STRING_BYTES = 1024 * 1024;
export const MAX_CODEC_ID_LENGTH = 80;
export const MAX_CODEC_NAME_LENGTH = 64;
export const MAX_CODEC_DESCRIPTION_LENGTH = 240;
export const MAX_CODEC_CHANNEL_LENGTH = 128;
export const MAX_CODEC_VERSION_PATTERNS = 32;
export const MAX_CODEC_VERSION_PATTERN_LENGTH = 64;
export const MAX_CODEC_STATES = 5;

export const CODEC_PRIMITIVE_TYPES = [
  "u8",
  "i8",
  "u16",
  "i16",
  "u32",
  "i32",
  "u64",
  "i64",
  "f32",
  "f64",
  "bool",
  "varint",
  "varlong",
  "uuid",
  "string",
  "cstring",
  "utf",
  "bytes",
  "rest",
  "nulList",
] as const;

export type CodecPrimitiveType = (typeof CODEC_PRIMITIVE_TYPES)[number];
export type CodecFieldType = CodecPrimitiveType | "array" | "struct" | "optional" | "switch";

export const CODEC_COUNT_PREFIXES = ["u8", "u16", "u32", "varint", "varlong"] as const;
export type CodecCountPrefix = (typeof CODEC_COUNT_PREFIXES)[number];
export type CodecCount = number | CodecCountPrefix;

export interface CodecFieldSpec {
  /** Field key in the decoded JSON; optional only for array/switch values. */
  name?: string;
  type: CodecFieldType;
  /** Byte order for multibyte primitive fields and count prefixes (default "be"). */
  endian?: "be" | "le";
  /** Fixed length or prefix type for `bytes`, and item count for `array`. */
  count?: CodecCount;
  /** Array item or optional payload schema. */
  of?: CodecFieldSpec;
  /** Struct members. */
  fields?: CodecFieldSpec[];
  /** Earlier sibling field selected by a `switch`. */
  on?: string;
  /** Switch cases keyed by `String(value)`. */
  cases?: Record<string, CodecFieldSpec>;
  /** Schema used when no switch case matches; omitted/null leaves the field null. */
  default?: CodecFieldSpec | null;
}

export interface PayloadCodecDefinition {
  id: string;
  name: string;
  description: string;
  channels: string[];
  /** Empty = all protocol states. */
  states: ProtocolState[];
  /** Empty = both directions. */
  directions: PacketDirection[];
  /** Empty = all versions. Supports `*` and `?` wildcards. */
  versions: string[];
  fields: CodecFieldSpec[];
}

export interface StoredCustomCodec extends PayloadCodecDefinition {
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CodecCatalogEntry extends PayloadCodecDefinition {
  source: "builtin" | "custom";
  builtin: boolean;
  enabled: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export type CodecDefinitionResult =
  { ok: true; codec: PayloadCodecDefinition } | { ok: false; error: string };

export type CodecManifestParseResult =
  { ok: true; entries: unknown[] } | { ok: false; message: string };

/** Context passed to a payload codec when a custom payload is captured. */
export interface CustomPayloadDecodeInput {
  channel: string;
  data: Uint8Array;
  packetName: string;
  state: ProtocolState;
  direction: PacketDirection;
  version: string;
}

export interface CustomPayloadDecodeOutcome {
  codec: PacketCodecSummary;
  decoded?: unknown;
  consumedBytes?: number;
  remainingBytes?: number;
}

export type CustomPayloadDecoder = (
  input: CustomPayloadDecodeInput,
) => CustomPayloadDecodeOutcome | null;

export const CODEC_MANIFEST_EXAMPLE = `{
  "format": "cheese-codecs@1",
  "codecs": [
    {
      "id": "example:player_status",
      "name": "Example player status",
      "description": "Decode a modded player status payload.",
      "channels": ["example:player_status"],
      "states": ["play"],
      "directions": ["incoming", "outgoing"],
      "fields": [
        { "name": "version", "type": "u8" },
        { "name": "name", "type": "string" },
        { "name": "health", "type": "f32" },
        {
          "name": "position",
          "type": "struct",
          "fields": [
            { "name": "x", "type": "i32" },
            { "name": "y", "type": "i32" },
            { "name": "z", "type": "i32" }
          ]
        },
        {
          "name": "tags",
          "type": "array",
          "count": "varint",
          "of": { "type": "string" }
        }
      ]
    }
  ]
}`;
