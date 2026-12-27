import {
  getProtocolVersion,
  resolveHandshakeVersion,
  supportsTransfer,
} from "@/main/protocol/catalog";

export interface HandshakePacket {
  protocolVersion: number;
  serverHost: string;
  serverPort: number;
  nextState: number;
}

export type LocalHandshakeOutcome =
  | { kind: "status"; protocolVersion: number; nextState: 1 }
  | { kind: "login"; protocolVersion: number; nextState: 2 | 3 }
  | { kind: "reject"; setLoginState: boolean; message: string };

/** Validate a client set_protocol handshake against the configured version. */
export function classifyLocalHandshake(
  handshake: HandshakePacket,
  selectedVersion: string,
): LocalHandshakeOutcome {
  const nextState = Number(handshake.nextState);
  const protocolVersion = Number(handshake.protocolVersion);

  if (nextState === 1) {
    return { kind: "status", protocolVersion, nextState: 1 };
  }

  if (nextState === 3 && !supportsTransfer(selectedVersion)) {
    return {
      kind: "reject",
      setLoginState: true,
      message: "Transfer handshakes require Minecraft 1.20.5 or newer.",
    };
  }

  if (nextState !== 2 && nextState !== 3) {
    return {
      kind: "reject",
      setLoginState: false,
      message: "Unsupported handshake next state.",
    };
  }

  const resolution = resolveHandshakeVersion(protocolVersion, selectedVersion);
  if (!resolution.matchesSelected) {
    const selectedProtocol = getProtocolVersion(selectedVersion);
    const detected = resolution.resolvedVersion
      ? ` (protocol ${protocolVersion}, ${resolution.resolvedVersion})`
      : ` (protocol ${protocolVersion})`;
    return {
      kind: "reject",
      setLoginState: true,
      message: `This proxy is configured for Minecraft ${selectedVersion} (protocol ${selectedProtocol}), but your client uses${detected}. Select the matching version in Cheese or use that Minecraft version.`,
    };
  }

  return { kind: "login", protocolVersion, nextState: nextState === 3 ? 3 : 2 };
}
