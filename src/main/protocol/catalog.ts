import { createHash } from "node:crypto";
import type { ProtocolState, VersionCatalog } from "@shared/contracts/models";
import { minecraftData, protocol as minecraftProtocol } from "./generated/nmpSlim.js";

export type MinecraftData = NonNullable<ReturnType<typeof minecraftData>>;
export type ProtocolClient = InstanceType<typeof minecraftProtocol.Client>;

export const SUPPORTED_VERSIONS: readonly string[] = [...minecraftProtocol.supportedVersions];
export const DEFAULT_VERSION: string = minecraftProtocol.defaultVersion;

export function getVersionCatalog(): VersionCatalog {
  return {
    versions: [...SUPPORTED_VERSIONS],
    defaultVersion: DEFAULT_VERSION,
  };
}

export function isSupportedVersion(version: string): boolean {
  return SUPPORTED_VERSIONS.includes(version);
}

export function loadVersionData(version: string): MinecraftData {
  const data = minecraftData(version);
  if (!data) {
    throw new Error(`No protocol data is available for version ${version}.`);
  }
  return data;
}

export function getProtocolVersion(version: string): number {
  const protocolVersion = loadVersionData(version).version.version;
  if (typeof protocolVersion !== "number") {
    throw new Error(`Version ${version} has no protocol number.`);
  }
  return protocolVersion;
}

export function supportsFeature(version: string, feature: string): boolean {
  const data = loadVersionData(version);
  const support = data.supportFeature as (name: string) => unknown;
  return Boolean(support(feature));
}

/** Whether the protocol version has the 1.20.5+ transfer packet/handshake intent. */
export function supportsTransfer(version: string): boolean {
  const protocolData = loadVersionData(version).protocol as {
    types?: Record<string, unknown>;
  };
  return Boolean(protocolData.types?.packet_common_transfer);
}

export interface HandshakeResolution {
  /** The protocol number announced by the client. */
  protocolVersion: number;
  /** Supported version matching the protocol number, if one exists. */
  resolvedVersion: string | null;
  /** Whether the announced protocol family belongs to the configured version. */
  matchesSelected: boolean;
}

/**
 * Resolves a handshake protocol number through minecraft-data's PC version index.
 * Several releases can share a protocol number (for example 1.20 and 1.20.1),
 * so matching the configured version's family is what matters for a session.
 */
export function resolveHandshakeVersion(
  protocolVersion: number,
  selectedVersion: string,
): HandshakeResolution {
  const selectedProtocol = getProtocolVersion(selectedVersion);
  const matchesSelected = protocolVersion === selectedProtocol;
  let resolvedVersion: string | null = matchesSelected ? selectedVersion : null;

  if (!resolvedVersion) {
    const indexed = minecraftData.postNettyVersionsByProtocolVersion.pc[protocolVersion];
    const candidates = Array.isArray(indexed) ? indexed : indexed ? [indexed] : [];
    for (const candidate of candidates) {
      const direct = SUPPORTED_VERSIONS.find((version) => version === candidate.minecraftVersion);
      if (direct) {
        resolvedVersion = direct;
        break;
      }
      const byData = SUPPORTED_VERSIONS.find(
        (version) => minecraftData(version)?.version.version === protocolVersion,
      );
      if (byData) {
        resolvedVersion = byData;
        break;
      }
    }
  }

  return { protocolVersion, resolvedVersion, matchesSelected };
}

export function offlineUuid(username: string): string {
  const hash = createHash("md5").update(`OfflinePlayer:${username}`, "utf8").digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x30;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function stripUuidDashes(uuid: string): string {
  return uuid.replaceAll("-", "").toLowerCase();
}

export function readVarInt(buffer: Uint8Array, offset = 0): { value: number; size: number } {
  let value = 0;
  let size = 0;

  while (size < 5) {
    const byte = buffer[offset + size];
    if (byte === undefined) {
      throw new Error("Incomplete VarInt");
    }
    value |= (byte & 0x7f) << (7 * size);
    size += 1;
    if ((byte & 0x80) === 0) {
      return { value: value >>> 0, size };
    }
  }

  throw new Error("VarInt is too large");
}

export function packetIdFromBuffer(buffer: Uint8Array): number {
  return readVarInt(buffer, 0).value;
}

export function toProtocolState(state: string): ProtocolState {
  switch (state) {
    case "status":
    case "login":
    case "configuration":
    case "play":
      return state;
    default:
      return "handshaking";
  }
}

export function int64Buffer(value: bigint): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(value, 0);
  return buffer;
}

export const protocol = minecraftProtocol;
export { minecraftData } from "./generated/nmpSlim.js";
