import type { AppError, ProtocolState } from "@shared/contracts/models";
import { formatDisconnectComponent } from "./proxySessionSupport";

function errorContext(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function localConnectionError(error: Error): AppError {
  return {
    code: "client_protocol_error",
    title: "Client connection error",
    message: "The Minecraft client connection failed while processing a packet.",
    hint: "Make sure the client version matches the selected version and try again.",
    context: error.message,
  };
}

export function upstreamConnectError(
  targetHost: string,
  targetPort: number,
  error: Error,
): AppError {
  return {
    code: "upstream_connect_failed",
    title: "Could not reach the target server",
    message: `Cheese could not connect to ${targetHost}:${targetPort}.`,
    hint: "Check the target address, port and your internet connection, then start listening again.",
    context: error.message,
  };
}

export function upstreamConnectionError(error: Error): AppError {
  return {
    code: "upstream_connection_error",
    title: "Target server connection failed",
    message: "The connection to the target server was interrupted.",
    hint: "Reconnect your Minecraft client. If it keeps happening, check the server status.",
    context: error.message,
  };
}

export function chatSigningError(title: string, message: string, error: unknown): AppError {
  return {
    code: "chat_signing_failed",
    title,
    message,
    context: errorContext(error),
  };
}

export function authFailureError(error: unknown): AppError {
  return {
    code: "auth_failed",
    title: "Minecraft authentication failed",
    message: "The target server requested encryption, but the account could not be authenticated.",
    hint: "If this is a Microsoft account, refresh your sign-in. Offline accounts can only join offline-mode servers.",
    context: errorContext(error),
  };
}

export interface LocalDisconnectPacket {
  name: "disconnect" | "kick_disconnect";
  params: { reason: unknown };
}

export function disconnectPacketForLocalState(
  localState: ProtocolState,
  version: string,
  message: string,
): LocalDisconnectPacket | null {
  if (localState === "login") {
    return { name: "disconnect", params: { reason: JSON.stringify({ text: message }) } };
  }
  if (localState === "configuration") {
    return {
      name: "disconnect",
      params: { reason: formatDisconnectComponent(version, message) },
    };
  }
  if (localState === "play") {
    return {
      name: "kick_disconnect",
      params: { reason: formatDisconnectComponent(version, message) },
    };
  }
  return null;
}

export function isLocalStateCompatibleForForward(
  localState: ProtocolState,
  upstreamState: ProtocolState,
  packetState: ProtocolState,
): boolean {
  if (packetState === "status") return localState === "status";
  if (packetState === "login") return localState === "login" && upstreamState === "login";
  if (packetState === "configuration") {
    return localState === "configuration" && upstreamState === "configuration";
  }
  return localState === "play" && upstreamState === "play";
}
