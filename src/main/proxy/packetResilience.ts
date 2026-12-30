import type {
  PacketDirection,
  PacketValidationReason,
  ProtocolState,
} from "@shared/contracts/models";
import { type ProtocolClient, readVarInt } from "@/main/protocol/catalog";
import { readPacketMappings } from "@/main/protocol/packetTypes";

/** Parse-time invalid reasons (lazy round-trip reasons live in validation.ts). */
export type ImmediateInvalidReason = Extract<
  PacketValidationReason,
  "unknown_packet_id" | "decode_error" | "trailing_bytes"
>;

export interface InvalidPacketMetadata {
  reason: ImmediateInvalidReason;
  diagnostic: string;
  packetId: number;
  rawLength: number;
}

const invalidPacketMetadata = new WeakMap<object, InvalidPacketMetadata>();

/** Retrieve invalid-packet metadata registered by the resilient parser, if any. */
export function getInvalidPacketMetadata(data: unknown): InvalidPacketMetadata | undefined {
  if ((typeof data !== "object" || data === null) && typeof data !== "function") return undefined;
  return invalidPacketMetadata.get(data as object);
}

function registerInvalidPacketMetadata(data: object, metadata: InvalidPacketMetadata): void {
  invalidPacketMetadata.set(data, metadata);
}

const packetNameTables = new Map<string, Map<number, string>>();

/**
 * Packet id → name table for one version/state/direction, read from the
 * version-specific protocol data. Used to keep the real packet name when its
 * body fails to decode and to name unknown ids deterministically.
 */
export function packetNameForId(
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
  packetId: number,
): string | null {
  const key = `${version}\u0000${state}\u0000${direction}`;
  let table = packetNameTables.get(key);
  if (!table) {
    table = new Map<number, string>();
    try {
      for (const mapping of readPacketMappings(version, state, direction)) {
        table.set(mapping.packetId, mapping.name);
      }
    } catch {
      // Missing protocol data simply leaves the table empty.
    }
    packetNameTables.set(key, table);
  }
  return table.get(packetId) ?? null;
}

/** Deterministic captured name for an unmapped packet id. */
export function unknownPacketName(packetId: number): string {
  return `unknown_packet_0x${packetId.toString(16).padStart(2, "0")}`;
}

/** Print a protocol diagnostic to the main-process console. Never throws. */
export function reportProtocolDiagnostic(
  diagnostic: string,
  context?: {
    version?: string;
    state?: ProtocolState;
    direction?: PacketDirection;
    raw?: Uint8Array;
  },
): void {
  const details: string[] = [];
  if (context?.state) details.push(context.state);
  if (context?.direction) {
    details.push(context.direction === "incoming" ? "toClient" : "toServer");
  }
  if (context?.version) details.push(`Java ${context.version}`);
  if (context?.raw) {
    const prefix = Buffer.from(context.raw.subarray(0, 24)).toString("hex");
    details.push(
      `${context.raw.length} byte${context.raw.length === 1 ? "" : "s"}: ${prefix}${context.raw.length > 24 ? "…" : ""}`,
    );
  }
  try {
    console.warn(
      `[Cheese] Protocol diagnostic: ${diagnostic}${details.length > 0 ? ` (${details.join(" · ")})` : ""}`,
    );
  } catch {
    // Diagnostics must never break packet forwarding.
  }
}

function readPacketId(raw: Buffer): { value: number } | null {
  if (raw.length === 0) return null;
  try {
    return { value: readVarInt(raw, 0).value };
  } catch {
    return null;
  }
}

function cleanDecodeError(error: unknown): string {
  const candidate =
    error && typeof error === "object"
      ? (error as Error & { partialReadError?: boolean })
      : undefined;
  let message = typeof candidate?.message === "string" ? candidate.message.trim() : "";
  message = message.replace(/^Read error for .*?:\s*/i, "").trim();
  if (
    !message ||
    /^undefined$/i.test(message) ||
    /^Read error for undefined\s*:\s*undefined$/i.test(message)
  ) {
    return candidate?.partialReadError
      ? "unexpected end of packet body"
      : "packet body could not be decoded";
  }
  if (message.length > 240) message = `${message.slice(0, 239)}…`;
  return message;
}

function invalidDataObject(
  diagnostic: string,
  rawLength: number,
  packetId: number | null,
): Record<string, unknown> {
  return {
    invalid: true,
    diagnostic,
    ...(packetId !== null ? { packetId: `0x${packetId.toString(16).padStart(2, "0")}` } : {}),
    rawLength,
  };
}

interface ParsedPacketLike {
  data?: { name?: unknown; params?: unknown };
  metadata?: Record<string, unknown> & { size?: unknown };
  buffer?: unknown;
  fullBuffer?: unknown;
}

export interface ResilientParserOptions {
  /** Selected/bucket version used for protocol-name lookups and diagnostics. */
  version: string;
  state: ProtocolState;
  /** Capture direction of packets read by this deserializer. */
  direction: PacketDirection;
}

const installedDeserializers = new WeakSet<object>();

function buildInvalidParsedPacket(
  raw: Buffer,
  options: ResilientParserOptions,
  input: {
    reason: ImmediateInvalidReason;
    idInfo: { value: number } | null;
    mappedName: string | null;
    detail?: string;
    consumedBytes?: number;
  },
): ParsedPacketLike {
  const packetId = input.idInfo?.value ?? null;
  const mappedName = input.mappedName;
  const baseName =
    mappedName ?? (packetId !== null ? unknownPacketName(packetId) : "unknown_packet");
  const idHex = packetId !== null ? `0x${packetId.toString(16).padStart(2, "0")}` : null;
  const wireDirection = options.direction === "incoming" ? "toClient" : "toServer";
  const where = `${options.state}/${wireDirection}`;

  let diagnostic: string;
  if (input.reason === "unknown_packet_id") {
    diagnostic =
      input.detail ??
      (idHex
        ? `Unknown packet id ${idHex} in ${where}; raw bytes forwarded unchanged.`
        : `Unknown packet id in ${where}; raw bytes forwarded unchanged.`);
  } else if (input.reason === "trailing_bytes") {
    const consumed = input.consumedBytes ?? 0;
    const trailing = Math.max(0, raw.length - consumed);
    diagnostic = `${mappedName ?? baseName}${idHex ? ` (${idHex})` : ""} in ${where} consumed ${consumed} of ${raw.length} bytes (${trailing} trailing); raw bytes forwarded unchanged.`;
  } else if (mappedName) {
    diagnostic = `Could not decode ${mappedName}${idHex ? ` (${idHex})` : ""} in ${where}: ${input.detail ?? "malformed packet body"}; raw bytes forwarded unchanged.`;
  } else if (idHex) {
    diagnostic = `Could not decode packet ${idHex} in ${where}: ${input.detail ?? "malformed packet body"}; raw bytes forwarded unchanged.`;
  } else {
    diagnostic = `Could not read packet id in ${where}: ${input.detail ?? "malformed packet body"}; raw bytes forwarded unchanged.`;
  }

  const data = invalidDataObject(diagnostic, raw.length, packetId);
  registerInvalidPacketMetadata(data, {
    reason: input.reason,
    diagnostic,
    packetId: packetId ?? 0,
    rawLength: raw.length,
  });
  reportProtocolDiagnostic(diagnostic, {
    version: options.version,
    state: options.state,
    direction: options.direction,
    raw,
  });

  return {
    data: { name: baseName, params: data },
    metadata: {
      size: raw.length,
      invalid: true,
      diagnostic,
      reason: input.reason,
      ...(packetId !== null ? { packetId } : {}),
    },
    buffer: raw,
    fullBuffer: raw,
  };
}

function coerceRawBuffer(rawInput: unknown): Buffer {
  if (Buffer.isBuffer(rawInput)) return rawInput;
  if (rawInput instanceof Uint8Array) return Buffer.from(rawInput);
  if (rawInput instanceof ArrayBuffer) return Buffer.from(new Uint8Array(rawInput));
  if (typeof rawInput === "string") return Buffer.from(rawInput);
  return Buffer.from((rawInput as ArrayLike<number> | undefined) ?? []);
}

function parseWithResilience(
  rawInput: unknown,
  originalParse: (buffer: Buffer) => unknown,
  options: ResilientParserOptions,
): unknown {
  const raw = coerceRawBuffer(rawInput);
  // NMP's topBitSetTerminatedArray reader clears the continuation bit in the
  // input buffer in place. Decode a copy so relayed/captured raw bytes stay
  // untouched, and report the original buffer on the parsed packet.
  const decodeBuffer = Buffer.from(raw);

  try {
    const parsed = originalParse(decodeBuffer) as ParsedPacketLike;
    const packetName = parsed?.data?.name;
    const consumed = Number(parsed?.metadata?.size ?? 0);
    if (typeof packetName === "string") {
      if (consumed === raw.length) {
        parsed.buffer = raw;
        parsed.fullBuffer = raw;
        return parsed;
      }

      const idInfo = readPacketId(raw);
      const mappedName = packetName || null;
      const params = parsed.data?.params;
      const invalidPacket = buildInvalidParsedPacket(raw, options, {
        reason: "trailing_bytes",
        idInfo,
        mappedName,
        consumedBytes: Number.isFinite(consumed) ? consumed : 0,
      });
      // Keep parsed decoded fields for trailing-byte packets; attach the same
      // invalid metadata/diagnostic to the preserved data object.
      const diagnostic = (invalidPacket.data?.params as { diagnostic?: string })?.diagnostic;
      if (params && typeof params === "object" && diagnostic) {
        registerInvalidPacketMetadata(params, {
          reason: "trailing_bytes",
          diagnostic,
          packetId: idInfo?.value ?? 0,
          rawLength: raw.length,
        });
        return {
          data: { name: mappedName, params },
          metadata: {
            ...(parsed.metadata ?? {}),
            size: raw.length,
            invalid: true,
            diagnostic,
            reason: "trailing_bytes",
            ...(idInfo ? { packetId: idInfo.value } : {}),
          },
          buffer: raw,
          fullBuffer: raw,
        };
      }
      return invalidPacket;
    }

    // NMP's mapper falls back to the numeric id when the packet id is unknown.
    const idInfo = readPacketId(raw);
    const numericId =
      typeof packetName === "number" &&
      Number.isInteger(packetName) &&
      packetName >= 0 &&
      packetName <= 0xffff_ffff
        ? packetName
        : null;
    const effectiveId = idInfo ?? (numericId !== null ? { value: numericId } : null);
    const mappedName =
      effectiveId !== null
        ? packetNameForId(options.version, options.state, options.direction, effectiveId.value)
        : null;
    return buildInvalidParsedPacket(raw, options, {
      reason: "unknown_packet_id",
      idInfo: effectiveId,
      mappedName,
      detail:
        effectiveId !== null
          ? `Unknown packet id 0x${effectiveId.value.toString(16).padStart(2, "0")} in ${options.state}/${options.direction === "incoming" ? "toClient" : "toServer"}; raw bytes forwarded unchanged.`
          : `Unknown or malformed packet id in ${options.state}/${options.direction === "incoming" ? "toClient" : "toServer"}; raw bytes forwarded unchanged.`,
    });
  } catch (error) {
    const idInfo = readPacketId(raw);
    const mappedName =
      idInfo !== null
        ? packetNameForId(options.version, options.state, options.direction, idInfo.value)
        : null;
    return buildInvalidParsedPacket(raw, options, {
      reason: "decode_error",
      idInfo,
      mappedName,
      detail: cleanDecodeError(error),
    });
  }
}

/**
 * Replace one NMP deserializer's `parsePacketBuffer` with a resilient version
 * that never throws: unknown ids, malformed bodies, and trailing bytes become
 * synthetic invalid packets carrying the original raw frame and a diagnostic.
 *
 * NMP recreates its deserializer whenever `client.state` changes, so call this
 * after every state assignment (ProxySession does this in its state helper).
 */
export function installResilientDeserializer(
  client: ProtocolClient,
  options: ResilientParserOptions,
): void {
  const deserializer = client.deserializer as unknown as
    | ({ parsePacketBuffer?: (buffer: Buffer) => unknown } & object)
    | undefined;
  if (!deserializer || typeof deserializer.parsePacketBuffer !== "function") return;
  if (installedDeserializers.has(deserializer)) return;
  installedDeserializers.add(deserializer);
  const original = deserializer.parsePacketBuffer.bind(deserializer);
  deserializer.parsePacketBuffer = (buffer: Buffer) =>
    parseWithResilience(buffer, original, options);
}
