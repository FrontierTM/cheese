import type {
  PacketDirection,
  PacketValidation,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { loadVersionData, protocol } from "@/main/protocol/catalog";
import { reportProtocolDiagnostic } from "@/main/proxy/packetResilience";

export interface ValidationPacketInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  raw: Buffer;
  data: unknown;
  validity?: PacketValidity;
  diagnostic?: string;
}

type Serializer = ReturnType<typeof protocol.createSerializer>;

const serializerCache = new Map<string, Serializer>();

function nmpState(state: ProtocolState): (typeof protocol.states)[keyof typeof protocol.states] {
  switch (state) {
    case "handshaking":
      return protocol.states.HANDSHAKING;
    case "status":
      return protocol.states.STATUS;
    case "login":
      return protocol.states.LOGIN;
    case "configuration":
      return protocol.states.CONFIGURATION;
    case "play":
      return protocol.states.PLAY;
  }
}

function serializerFor(
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
): Serializer {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  // Incoming packets are clientbound (toClient), which NMP serializes with the
  // server-side codec; outgoing packets are serverbound (toServer).
  const isServer = direction === "incoming";
  const key = `${codecVersion}\u0000${state}\u0000${isServer ? "toClient" : "toServer"}`;
  let serializer = serializerCache.get(key);
  if (!serializer) {
    serializer = protocol.createSerializer({
      isServer,
      version: codecVersion,
      state: nmpState(state),
      customPackets: undefined,
    });
    serializerCache.set(key, serializer);
  }
  return serializer;
}

function firstDifference(captured: Buffer, reencoded: Buffer): number {
  const shared = Math.min(captured.length, reencoded.length);
  for (let index = 0; index < shared; index += 1) {
    if (captured[index] !== reencoded[index]) return index;
  }
  return shared;
}

function hexByte(buffer: Buffer, offset: number): string {
  const value = buffer[offset];
  return value === undefined ? "end" : `0x${value.toString(16).padStart(2, "0")}`;
}

/**
 * Validate one stored packet without touching the capture hot path:
 * - immediate decode failures stay invalid with their stored diagnostic;
 * - normally decoded packets are re-encoded with the matching direction codec
 *   and byte-compared with the captured raw payload.
 *
 * Never throws. Diagnostics for newly discovered invalid packets are printed
 * to the main-process console once (PacketStore caches the result per packet).
 */
export function validateStoredPacket(input: ValidationPacketInput): PacketValidation {
  const rawBytes = input.raw.length;
  if (input.validity === "invalid") {
    return {
      validity: "invalid",
      reason: "decode_error",
      diagnostic: input.diagnostic ?? "Packet could not be decoded.",
      rawBytes,
    };
  }

  const baseName = payloadBasePacketName(input.name);
  let reencoded: Buffer;
  try {
    const serializer = serializerFor(input.version, input.state, input.direction);
    const result = serializer.createPacketBuffer({ name: baseName, params: input.data });
    reencoded = Buffer.isBuffer(result) ? result : Buffer.from(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const diagnostic = `Could not re-encode ${baseName} for validation: ${message}`;
    reportProtocolDiagnostic(diagnostic, {
      version: input.version,
      state: input.state,
      direction: input.direction,
      raw: input.raw,
    });
    return {
      validity: "invalid",
      reason: "encode_error",
      diagnostic,
      rawBytes,
    };
  }

  if (reencoded.length === input.raw.length && reencoded.equals(input.raw)) {
    return {
      validity: "valid",
      reason: "valid",
      rawBytes,
      encodedBytes: reencoded.length,
    };
  }

  const first = firstDifference(input.raw, reencoded);
  const diagnostic = `Re-encoded ${baseName} differs from captured bytes (${rawBytes} captured vs ${reencoded.length} encoded; first difference at byte ${first}: captured ${hexByte(input.raw, first)}, re-encoded ${hexByte(reencoded, first)}).`;
  reportProtocolDiagnostic(diagnostic, {
    version: input.version,
    state: input.state,
    direction: input.direction,
    raw: input.raw,
  });
  return {
    validity: "invalid",
    reason: "round_trip_mismatch",
    diagnostic,
    rawBytes,
    encodedBytes: reencoded.length,
    firstDifference: first,
  };
}
