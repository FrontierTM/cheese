import type { CustomPayloadDecodeOutcome, CustomPayloadDecoder } from "@shared/codecs";
import type {
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketValidation,
  ProtocolState,
} from "@shared/contracts/models";
import {
  customPayloadBytes,
  customPayloadChannel,
  formatCustomPayloadPacketName,
  isCustomPayloadPacketName,
  payloadBasePacketName,
  splitPayloadPacketName,
} from "@shared/protocol/customPayload";
import { RELAYED_PACKET } from "@shared/protocol/provenance";
import { decodeWithBuiltinCodecs } from "@/main/codecs/codecService";
import { packetIdFromBuffer } from "@/main/protocol/catalog";
import { getInvalidPacketMetadata } from "@/main/proxy/packetResilience";
import type { CaptureRecordInput } from "./proxySessionTypes";

export interface BuildCaptureRecordInput {
  sessionId: number;
  version: string;
  direction: PacketDirection;
  state: ProtocolState;
  name: string;
  raw: Buffer;
  data: unknown;
  provenance?: PacketProvenance;
  decodeCustomPayload?: CustomPayloadDecoder;
  timestamp: number;
}

/** Build one capture record, decoding custom payloads and flagging invalid frames. */
export function buildCaptureRecord(input: BuildCaptureRecordInput): CaptureRecordInput {
  const {
    sessionId,
    version,
    direction,
    state,
    name,
    raw,
    data,
    provenance = RELAYED_PACKET,
    decodeCustomPayload,
    timestamp,
  } = input;
  const invalidMetadata = getInvalidPacketMetadata(data);
  let packetId: number;
  try {
    packetId = packetIdFromBuffer(raw);
  } catch {
    // A malformed packet should not prevent capture of what was seen.
    packetId = invalidMetadata?.packetId ?? 0;
  }

  let capturedName = name;
  let capturedData = data;
  let channel: string | undefined;
  let codec: PacketCodecSummary | undefined;
  if (isCustomPayloadPacketName(name)) {
    const payloadChannel = customPayloadChannel(data);
    capturedName = formatCustomPayloadPacketName(name, data);
    channel = payloadChannel ?? splitPayloadPacketName(capturedName).identifier ?? undefined;
    const bytes = customPayloadBytes(data);
    if (channel && bytes) {
      const decoder = decodeCustomPayload ?? decodeWithBuiltinCodecs;
      let outcome: CustomPayloadDecodeOutcome | null = null;
      try {
        outcome = decoder({
          channel,
          data: bytes,
          packetName: payloadBasePacketName(name),
          state,
          direction,
          version,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        outcome = {
          codec: {
            id: "cheese:decoder-error",
            label: "Payload decoder",
            source: "custom",
            status: "error",
            error: message.slice(0, 240),
          },
        };
      }
      if (outcome) {
        codec = outcome.codec;
        if (data && typeof data === "object" && !Array.isArray(data)) {
          capturedData = {
            ...(data as Record<string, unknown>),
            ...(outcome.decoded !== undefined ? { decoded: outcome.decoded } : {}),
            codec: {
              id: outcome.codec.id,
              label: outcome.codec.label,
              source: outcome.codec.source,
              status: outcome.codec.status,
              ...(outcome.codec.error ? { error: outcome.codec.error } : {}),
              ...(outcome.consumedBytes !== undefined
                ? { consumedBytes: outcome.consumedBytes }
                : {}),
              ...(outcome.remainingBytes !== undefined
                ? { remainingBytes: outcome.remainingBytes }
                : {}),
            },
          };
        }
      }
    }
  }

  return {
    sessionId,
    direction,
    state,
    version,
    packetId,
    name: capturedName,
    ...(channel ? { channel } : {}),
    ...(codec ? { codec } : {}),
    provenance,
    ...(invalidMetadata
      ? {
          validity: "invalid" as const,
          diagnostic: invalidMetadata.diagnostic,
          validation: {
            validity: "invalid" as const,
            reason: invalidMetadata.reason,
            diagnostic: invalidMetadata.diagnostic,
            rawBytes: raw.length,
          } satisfies PacketValidation,
        }
      : {}),
    data: capturedData,
    raw,
    timestamp,
  };
}
