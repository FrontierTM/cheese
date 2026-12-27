import type { ProtocolState } from "@shared/contracts/models";
import {
  formatCustomPayloadPacketName,
  payloadBasePacketName,
} from "@shared/protocol/customPayload";
import { loadVersionData, protocol, readVarInt } from "@/main/protocol/catalog";
import { packetNameForId, unknownPacketName } from "@/main/proxy/packetResilience";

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

type Deserializer = ReturnType<typeof protocol.createDeserializer>;

export class IncomingDecoder {
  private readonly cache = new Map<ProtocolState, Deserializer>();
  private readonly codecVersion: string;

  constructor(private readonly version: string) {
    this.codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  }

  private forState(state: ProtocolState): Deserializer {
    let deserializer = this.cache.get(state);
    if (!deserializer) {
      deserializer = protocol.createDeserializer({
        isServer: false,
        version: this.codecVersion,
        state: nmpState(state),
        noErrorLogging: true,
      } as Parameters<typeof protocol.createDeserializer>[0] & { noErrorLogging: boolean });
      this.cache.set(state, deserializer);
    }
    return deserializer;
  }

  decode(
    state: ProtocolState,
    raw: Buffer,
  ): {
    name: string;
    baseName: string;
    packetId: number;
    data: unknown;
    validity?: "invalid";
    diagnostic?: string;
  } {
    let packetId = 0;
    try {
      packetId = readVarInt(raw, 0).value;
    } catch {
      // Leave packetId at 0; the names below still identify an unreadable frame.
    }
    const fallbackName =
      packetNameForId(this.version, state, "incoming", packetId) ?? unknownPacketName(packetId);
    try {
      const parsed = this.forState(state).parsePacketBuffer(raw) as {
        data?: { name?: unknown; params?: unknown };
        metadata?: { size?: unknown };
      };
      const rawName = parsed?.data?.name;
      if (typeof rawName !== "string") {
        const diagnostic = `Unknown packet id 0x${packetId.toString(16).padStart(2, "0")} in ${state}/toClient.`;
        return {
          name: fallbackName,
          baseName: payloadBasePacketName(fallbackName),
          packetId,
          data: this.invalidData(diagnostic, raw.length, packetId),
          validity: "invalid",
          diagnostic,
        };
      }
      const params = parsed.data?.params;
      const consumed = Number(parsed.metadata?.size ?? raw.length);
      if (Number.isFinite(consumed) && consumed !== raw.length) {
        const diagnostic = `${rawName} in ${state}/toClient consumed ${consumed} of ${raw.length} bytes (${raw.length - consumed} trailing).`;
        return {
          name: formatCustomPayloadPacketName(rawName, params),
          baseName: rawName,
          packetId,
          data: params,
          validity: "invalid",
          diagnostic,
        };
      }
      return {
        name: formatCustomPayloadPacketName(rawName, params),
        baseName: rawName,
        packetId,
        data: params,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : String(error);
      const diagnostic = `Could not decode ${fallbackName} in ${state}/toClient: ${message || "malformed packet body"}.`;
      return {
        name: fallbackName,
        baseName: payloadBasePacketName(fallbackName),
        packetId,
        data: this.invalidData(diagnostic, raw.length, packetId),
        validity: "invalid",
        diagnostic,
      };
    }
  }

  private invalidData(
    diagnostic: string,
    rawLength: number,
    packetId: number,
  ): Record<string, unknown> {
    return {
      invalid: true,
      diagnostic,
      packetId: `0x${packetId.toString(16).padStart(2, "0")}`,
      rawLength,
    };
  }
}
