import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import { loadVersionData, protocol } from "@/main/protocol/catalog";

type Serializer = ReturnType<typeof protocol.createSerializer>;

type Deserializer = ReturnType<typeof protocol.createDeserializer>;

const serializerCache = new Map<string, Serializer>();
const deserializerCache = new Map<string, Deserializer>();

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

/**
 * Cached NMP serializer for one version, protocol state, and packet direction.
 * Incoming packets are clientbound (`toClient`), which NMP serializes with the
 * server-side codec; outgoing packets are serverbound (`toServer`).
 */
export function serializerForPacket(
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
): Serializer {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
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

export interface SerializePacketInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  name: string;
  data: Record<string, unknown>;
}

/** Encode a packet payload (packet id + body) with the matching version codec. */
export function serializePacket(input: SerializePacketInput): Buffer {
  const result = serializerForPacket(
    input.version,
    input.state,
    input.direction,
  ).createPacketBuffer({
    name: input.name,
    params: input.data,
  });
  return Buffer.isBuffer(result) ? result : Buffer.from(result);
}

/** Cached NMP deserializer for one version, protocol state, and packet direction. */
export function deserializerForPacket(
  version: string,
  state: ProtocolState,
  direction: PacketDirection,
): Deserializer {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  const isServer = direction === "outgoing";
  const key = `${codecVersion}\u0000${state}\u0000${isServer ? "toServer" : "toClient"}`;
  let deserializer = deserializerCache.get(key);
  if (!deserializer) {
    deserializer = protocol.createDeserializer({
      isServer,
      version: codecVersion,
      state: nmpState(state),
      customPackets: undefined,
    });
    deserializerCache.set(key, deserializer);
  }
  return deserializer;
}

export interface DeserializePacketInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  raw: Buffer;
}

/** Decode a packet payload (packet id + body) into its protocol-shaped name and fields. */
export function deserializePacket(input: DeserializePacketInput): {
  name: string;
  data: Record<string, unknown>;
} {
  const parsed = deserializerForPacket(
    input.version,
    input.state,
    input.direction,
  ).parsePacketBuffer(Buffer.from(input.raw)) as {
    data?: { name?: unknown; params?: unknown };
  };
  if (typeof parsed.data?.name !== "string") {
    throw new Error("Decoded packet did not contain a packet name.");
  }
  const params = parsed.data.params;
  return {
    name: parsed.data.name,
    data:
      params && typeof params === "object" && !Array.isArray(params)
        ? (params as Record<string, unknown>)
        : {},
  };
}
