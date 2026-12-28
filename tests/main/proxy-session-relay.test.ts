import { describe, expect, test } from "bun:test";
import type { ProtocolClient } from "@/main/protocol/catalog";
import { ProxySessionRelay } from "@/main/proxy/controllers/proxySessionRelay";
import type {
  CaptureRecordInput,
  PacketGateDecision,
} from "@/main/proxy/controllers/proxySessionTypes";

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
      version: "1.20.4",
      direction: "incoming",
      state: "play",
      name: "keep_alive",
      packetId: 1,
    });
    expect(captured[0]?.raw).toEqual(Buffer.from([1, 2]));
  });

  test("lets a packet interceptor drop or replace relayed packets with script provenance", () => {
    const localWrites: string[] = [];
    const upstreamWrites: string[] = [];
    const captured: CaptureRecordInput[] = [];
    const local = fakeClient(localWrites);
    const upstream = fakeClient(upstreamWrites);
    const relay = new ProxySessionRelay({
      version: "1.20.4",
      capture: (record) => captured.push(record),
      local,
      upstream: () => upstream,
      interceptPacket: (input) => {
        if (input.direction === "incoming" && input.name === "keep_alive") {
          return { action: "drop" };
        }
        if (input.direction === "outgoing") {
          return {
            action: "replace",
            raw: Buffer.from("ff", "hex"),
            data: { ...(input.data as Record<string, unknown>), patched: true },
          };
        }
        return { action: "allow" };
      },
    });

    relay.forwardToLocal(Buffer.from("01", "hex"), "play", "keep_alive", { keepAliveId: 1n });
    relay.forwardToUpstream(Buffer.from("02", "hex"), "play", "chat_command", { command: "hi" });
    relay.forwardToLocal(Buffer.from("03", "hex"), "play", "set_time", { time: 5n });

    expect(localWrites).toEqual(["03"]);
    expect(upstreamWrites).toEqual(["ff"]);
    expect(captured).toHaveLength(2);
    expect(captured[0]).toMatchObject({
      direction: "outgoing",
      name: "chat_command",
      data: { command: "hi", patched: true },
      provenance: { kind: "proxy_rewritten", reason: "script_rewritten" },
    });
    expect(captured[0]?.raw).toEqual(Buffer.from("ff", "hex"));
    expect(captured[1]).toMatchObject({
      direction: "incoming",
      name: "set_time",
      provenance: { kind: "relayed" },
    });
  });

  test("allows the packet when the interceptor throws", () => {
    const writes: string[] = [];
    const relay = new ProxySessionRelay({
      version: "1.20.4",
      capture: () => {},
      local: fakeClient(writes),
      upstream: () => undefined,
      interceptPacket: () => {
        throw new Error("hook failed");
      },
    });
    relay.forwardToLocal(Buffer.from("0a", "hex"), "play", "set_time", {});
    expect(writes).toEqual(["0a"]);
  });

  test("awaits an async gate and records gate rewrites with intercept provenance", async () => {
    const writes: string[] = [];
    const captured: CaptureRecordInput[] = [];
    const settled: Array<(decision: PacketGateDecision) => void> = [];
    const relay = new ProxySessionRelay({
      version: "1.20.4",
      capture: (record) => captured.push(record),
      local: fakeClient(writes),
      upstream: () => undefined,
      gatePacket: (input) =>
        input.name === "keep_alive"
          ? new Promise<PacketGateDecision>((resolve) => settled.push(resolve))
          : { action: "allow" },
    });

    relay.forwardToLocal(Buffer.from("0a", "hex"), "play", "keep_alive", { keepAliveId: 1n });
    relay.forwardToLocal(Buffer.from("0b", "hex"), "play", "set_time", { time: 5n });
    expect(writes).toEqual(["0b"]);
    expect(captured).toHaveLength(1);

    settled[0]?.({ action: "replace", raw: Buffer.from("ff", "hex"), data: { keepAliveId: 2n } });
    await Promise.resolve();

    expect(writes).toEqual(["0b", "ff"]);
    expect(captured).toHaveLength(2);
    expect(captured[1]).toMatchObject({
      direction: "incoming",
      name: "keep_alive",
      data: { keepAliveId: 2n },
      provenance: { kind: "proxy_rewritten", reason: "intercept_rewritten" },
    });
    expect(captured[1]?.raw).toEqual(Buffer.from("ff", "hex"));
  });

  test("allows a packet when an async gate rejects", async () => {
    const writes: string[] = [];
    const relay = new ProxySessionRelay({
      version: "1.20.4",
      capture: () => {},
      local: fakeClient(writes),
      upstream: () => undefined,
      gatePacket: () => Promise.reject(new Error("gate failed")),
    });
    relay.forwardToLocal(Buffer.from("0c", "hex"), "play", "set_time", {});
    expect(writes).toEqual([]);
    await Promise.resolve();
    expect(writes).toEqual(["0c"]);
  });

  test("forwards to upstream only when connected and captures outgoing packets", () => {
    const writes: string[] = [];
    const captured: CaptureRecordInput[] = [];
    const upstreamWrites: string[] = [];
    let upstream: ProtocolClient | undefined;
    const relay = new ProxySessionRelay({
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
