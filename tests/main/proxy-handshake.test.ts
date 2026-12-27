import { describe, expect, test } from "bun:test";
import { getProtocolVersion } from "@/main/protocol/catalog";
import {
  classifyLocalHandshake,
  type HandshakePacket,
} from "@/main/proxy/controllers/proxySessionHandshake";

function handshake(protocolVersion: number, nextState: number): HandshakePacket {
  return { protocolVersion, serverHost: "play.example", serverPort: 25565, nextState };
}

describe("local handshake classification", () => {
  test("accepts status handshakes with the client protocol", () => {
    const outcome = classifyLocalHandshake(handshake(0, 1), "1.20.4");
    expect(outcome).toEqual({ kind: "status", protocolVersion: 0, nextState: 1 });
  });

  test("accepts login handshakes matching the selected protocol", () => {
    const protocol = getProtocolVersion("1.20.4");
    expect(classifyLocalHandshake(handshake(protocol, 2), "1.20.4")).toEqual({
      kind: "login",
      protocolVersion: protocol,
      nextState: 2,
    });
    expect(classifyLocalHandshake(handshake(protocol, 3), "1.20.4")).toEqual({
      kind: "reject",
      setLoginState: true,
      message: "Transfer handshakes require Minecraft 1.20.5 or newer.",
    });
    const transferProtocol = getProtocolVersion("1.21");
    expect(classifyLocalHandshake(handshake(transferProtocol, 3), "1.21")).toEqual({
      kind: "login",
      protocolVersion: transferProtocol,
      nextState: 3,
    });
  });

  test("rejects unsupported next states without changing login state", () => {
    expect(classifyLocalHandshake(handshake(0, 9), "1.20.4")).toEqual({
      kind: "reject",
      setLoginState: false,
      message: "Unsupported handshake next state.",
    });
  });

  test("rejects protocol mismatches with a version hint", () => {
    const protocol = getProtocolVersion("1.20.4");
    const outcome = classifyLocalHandshake(handshake(999_999, 2), "1.20.4");
    expect(outcome.kind).toBe("reject");
    if (outcome.kind !== "reject") return;
    expect(outcome.setLoginState).toBe(true);
    expect(outcome.message).toContain(`Minecraft 1.20.4 (protocol ${protocol})`);
    expect(outcome.message).toContain("protocol 999999");
    expect(outcome.message).toContain("Select the matching version in Cheese");
  });
});
