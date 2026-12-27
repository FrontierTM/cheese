import { describe, expect, test } from "bun:test";
import type { ProtocolClient } from "@/main/protocol/catalog";
import { ProxySessionRelay } from "@/main/proxy/controllers/proxySessionRelay";
import type { CaptureRecordInput } from "@/main/proxy/controllers/proxySessionTypes";

function fakeClient(writes: string[]): ProtocolClient {
  return {
    writeRaw: (raw: Buffer) => writes.push(raw.toString("hex")),
    serializer: {
      createPacketBuffer: ({ name, params }: { name: string; params: Record<string, unknown> }) =>
        Buffer.from(`${name}:${String(params.value ?? "")}`),
    },
  } as unknown as ProtocolClient;
}

describe("ProxySessionRelay", () => {
  test("serializes packets on the requested client codec", () => {
    const relay = new ProxySessionRelay({
      sessionId: 1,
      version: "1.20.4",
      capture: () => {},
      local: fakeClient([]),
      upstream: () => undefined,
    });
    expect(relay.serializeOn(fakeClient([]), "custom_payload", { value: 7 }).toString("utf8")).toBe(
      "custom_payload:7",
    );
  });

  test("forwards to local and records captured packets", () => {
    const writes: string[] = [];
    const captured: CaptureRecordInput[] = [];
    const relay = new ProxySessionRelay({
      sessionId: 12,
      version: "1.20.4",
      capture: (record) => captured.push(record),
      local: fakeClient(writes),
      upstream: () => undefined,
    });
    relay.forwardToLocal(Buffer.from([1, 2]), "play", "keep_alive", { ok: true });
    relay.forwardToLocal(Buffer.from([3]), "play", "keep_alive", {}, undefined, false);
    expect(writes).toEqual(["0102", "03"]);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      sessionId: 12,
      version: "1.20.4",
      direction: "incoming",
      state: "play",
      name: "keep_alive",
      packetId: 1,
    });
    expect(captured[0]?.raw).toEqual(Buffer.from([1, 2]));
  });

  test("forwards to upstream only when connected and captures outgoing packets", () => {
    const writes: string[] = [];
    const captured: CaptureRecordInput[] = [];
    const upstreamWrites: string[] = [];
    let upstream: ProtocolClient | undefined;
    const relay = new ProxySessionRelay({
      sessionId: 3,
      version: "1.20.4",
      capture: (record) => captured.push(record),
      local: fakeClient(writes),
      upstream: () => upstream,
    });
    relay.forwardToUpstream(Buffer.from([9]), "play", "chat_command", {});
    expect(captured).toEqual([]);
    expect(writes).toEqual([]);

    upstream = fakeClient(upstreamWrites);
    relay.forwardToUpstream(Buffer.from([9]), "play", "chat_command", {});
    expect(upstreamWrites).toEqual(["09"]);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({ direction: "outgoing", name: "chat_command" });
  });
});
