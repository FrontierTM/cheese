import type { TransferAuthorizationDetails } from "./proxySessionTypes";

export interface TransferDestination {
  host: string;
  port: number;
  packet: Record<string, unknown>;
}

/** Parse and validate the clientbound transfer packet's destination fields. */
export function parseTransferDestination(data: unknown): TransferDestination | null {
  const packet =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const host = typeof packet.host === "string" ? packet.host.trim() : "";
  const port = Number(packet.port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, packet };
}

export function buildTransferAuthorizationDetails(input: {
  sessionId: number;
  version: string;
  state: "configuration" | "play";
  host: string;
  port: number;
  fromHost: string;
  fromPort: number;
  timestamp: number;
}): TransferAuthorizationDetails {
  return {
    sessionId: input.sessionId,
    version: input.version,
    state: input.state,
    host: input.host,
    port: input.port,
    fromHost: input.fromHost,
    fromPort: input.fromPort,
    timestamp: input.timestamp,
  };
}

export function rewriteTransferPacket(
  packet: Record<string, unknown>,
  host: string,
  port: number,
): Record<string, unknown> {
  return { ...packet, host, port };
}
