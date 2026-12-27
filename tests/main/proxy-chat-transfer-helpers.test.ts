import { describe, expect, test } from "bun:test";
import {
  buildLoginSignature,
  chatSenderUuid,
  createChatSigner,
} from "@/main/proxy/controllers/proxyChatHelpers";
import {
  authFailureError,
  chatSigningError,
  disconnectPacketForLocalState,
  isLocalStateCompatibleForForward,
  localConnectionError,
  upstreamConnectError,
  upstreamConnectionError,
} from "@/main/proxy/controllers/proxySessionErrors";
import type { SessionIdentity } from "@/main/proxy/controllers/proxySessionTypes";
import {
  buildTransferAuthorizationDetails,
  parseTransferDestination,
  rewriteTransferPacket,
} from "@/main/proxy/controllers/proxyTransferHelpers";

const OFFLINE: SessionIdentity = {
  mode: "offline",
  username: "Tester",
  uuid: "00000000-0000-0000-0000-000000000001",
};

const MICROSOFT: SessionIdentity = {
  ...OFFLINE,
  mode: "microsoft",
  uuid: "00000000-0000-0000-0000-000000000002",
};

describe("proxy chat and transfer helpers", () => {
  test("parses and validates transfer destinations", () => {
    expect(parseTransferDestination({ host: " next.example ", port: "25565", extra: 1 })).toEqual({
      host: "next.example",
      port: 25565,
      packet: { host: " next.example ", port: "25565", extra: 1 },
    });
    expect(parseTransferDestination({ host: "next.example", port: 25565.5 })).toBeNull();
    expect(parseTransferDestination({ host: "next.example", port: 0 })).toBeNull();
    expect(parseTransferDestination({ host: "next.example", port: 65536 })).toBeNull();
    expect(parseTransferDestination({ host: "  ", port: 25565 })).toBeNull();
    expect(parseTransferDestination(null)).toBeNull();
    expect(parseTransferDestination([])).toBeNull();
  });

  test("builds authorization details and rewritten transfer packets", () => {
    const details = buildTransferAuthorizationDetails({
      sessionId: 4,
      version: "1.20.4",
      state: "play",
      host: "next.example",
      port: 25565,
      fromHost: "old.example",
      fromPort: 25566,
      timestamp: 123,
    });
    expect(details).toEqual({
      sessionId: 4,
      version: "1.20.4",
      state: "play",
      host: "next.example",
      port: 25565,
      fromHost: "old.example",
      fromPort: 25566,
      timestamp: 123,
    });
    expect(rewriteTransferPacket({ host: "a", port: 1, keep: true }, "b", 2)).toEqual({
      host: "b",
      port: 2,
      keep: true,
    });
  });

  test("selects chat signing UUIDs and honors the disabled flag", () => {
    expect(chatSenderUuid(OFFLINE, "spoofed-uuid")).toBe("spoofed-uuid");
    expect(chatSenderUuid(MICROSOFT, "spoofed-uuid")).toBe(MICROSOFT.uuid);
    expect(
      createChatSigner({
        version: "1.20.4",
        identity: OFFLINE,
        chatSigning: false,
        effectiveUuid: "spoofed-uuid",
      }),
    ).toBeUndefined();
    expect(
      createChatSigner({
        version: "1.20.4",
        identity: OFFLINE,
        effectiveUuid: "spoofed-uuid",
      }),
    ).toBeDefined();
  });

  test("builds no login signature without profile keys", () => {
    expect(buildLoginSignature("1.20.4", undefined)).toBeNull();
  });

  test("builds connection and signing error payloads", () => {
    const error = new Error("boom");
    expect(localConnectionError(error)).toMatchObject({
      code: "client_protocol_error",
      context: "boom",
    });
    expect(upstreamConnectError("play.example", 25565, error)).toMatchObject({
      code: "upstream_connect_failed",
      message: "Cheese could not connect to play.example:25565.",
    });
    expect(upstreamConnectionError(error)).toMatchObject({
      code: "upstream_connection_error",
      context: "boom",
    });
    expect(chatSigningError("Sign failed", "Could not sign.", "bad")).toMatchObject({
      code: "chat_signing_failed",
      title: "Sign failed",
      context: "bad",
    });
    expect(authFailureError(error)).toMatchObject({ code: "auth_failed", context: "boom" });
  });

  test("chooses disconnect packets by local protocol state", () => {
    expect(disconnectPacketForLocalState("handshaking", "1.20.4", "bye")).toBeNull();
    expect(disconnectPacketForLocalState("status", "1.20.4", "bye")).toBeNull();
    expect(disconnectPacketForLocalState("login", "1.20.4", "bye")).toEqual({
      name: "disconnect",
      params: { reason: JSON.stringify({ text: "bye" }) },
    });
    expect(disconnectPacketForLocalState("configuration", "1.20.4", "bye")?.name).toBe(
      "disconnect",
    );
    expect(disconnectPacketForLocalState("play", "1.20.4", "bye")?.name).toBe("kick_disconnect");
  });

  test("checks local/upstream state compatibility for queued forwarding", () => {
    expect(isLocalStateCompatibleForForward("status", "handshaking", "status")).toBe(true);
    expect(isLocalStateCompatibleForForward("play", "login", "login")).toBe(false);
    expect(isLocalStateCompatibleForForward("login", "login", "login")).toBe(true);
    expect(
      isLocalStateCompatibleForForward("configuration", "configuration", "configuration"),
    ).toBe(true);
    expect(isLocalStateCompatibleForForward("play", "play", "play")).toBe(true);
  });
});
