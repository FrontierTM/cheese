import type { PacketDirection, ProtocolState } from "@shared/contracts/models";
import * as nbt from "prismarine-nbt";
import { type ProtocolClient, protocol, supportsFeature } from "@/main/protocol/catalog";
import { installResilientDeserializer } from "@/main/proxy/packetResilience";

export function isControlState(state: ProtocolState): boolean {
  return state === "handshaking" || state === "status" || state === "login";
}

const SOCKET_TEARDOWN_CODES = new Set([
  "ECONNRESET",
  "EPIPE",
  "ECONNABORTED",
  "ERR_STREAM_DESTROYED",
  "ERR_STREAM_WRITE_AFTER_END",
]);

export function isSocketTeardownError(error: Error): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === "string" && SOCKET_TEARDOWN_CODES.has(code);
}

export const UNSAFE_RESEND_PACKETS = new Set([
  "finish_configuration",
  "start_configuration",
  "configuration_acknowledged",
  "login_acknowledged",
  "disconnect",
  "kick_disconnect",
  "transfer",
  "chat_session_update",
  "message_acknowledgement",
]);

export function formatDisconnectComponent(version: string, message: string): unknown {
  if (supportsFeature(version, "chatPacketsUseNbtComponents")) {
    return nbt.comp({ text: nbt.string(message) });
  }
  return JSON.stringify({ text: message });
}

export function setCodecState(
  client: ProtocolClient,
  state: ProtocolState,
  version: string,
  direction: PacketDirection,
): void {
  switch (state) {
    case "handshaking":
      client.state = protocol.states.HANDSHAKING;
      break;
    case "status":
      client.state = protocol.states.STATUS;
      break;
    case "login":
      client.state = protocol.states.LOGIN;
      break;
    case "configuration":
      client.state = protocol.states.CONFIGURATION;
      break;
    case "play":
      client.state = protocol.states.PLAY;
      break;
  }
  // NMP recreates its deserializer on every state change; reinstall the
  // resilient parser so unknown/unparseable frames never kill the session.
  installResilientDeserializer(client, { version, state, direction });
}

export function setCompression(client: ProtocolClient, threshold: number): void {
  // NMP's declaration types this property as string, but it accepts numbers.
  (client as unknown as { compressionThreshold: number }).compressionThreshold = threshold;
}
