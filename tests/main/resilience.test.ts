import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import type { PacketDirection } from "@shared/contracts/models";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import { PacketStore } from "@/main/capture/PacketStore";
import { validateStoredPacket } from "@/main/capture/packetValidation";
import { protocol } from "@/main/protocol/catalog";
import {
  getInvalidPacketMetadata,
  installResilientDeserializer,
  packetNameForId,
  unknownPacketName,
} from "@/main/proxy/packetResilience";
import { makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

setDefaultTimeout(90_000);

const { cleanups, backends } = registerTestResources(30);

function withWarningSpy<T>(fn: (warnings: string[]) => T): T {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    return fn(warnings);
  } finally {
    console.warn = original;
  }
}

async function withWarningSpyAsync<T>(fn: (warnings: string[]) => Promise<T>): Promise<T> {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    return await fn(warnings);
  } finally {
    console.warn = original;
  }
}

function parserClient(direction: PacketDirection = "incoming", version = "1.20.4") {
  // incoming = toClient (upstream/server -> client), outgoing = toServer.
  const client = new protocol.Client(direction === "outgoing", version);
  client.state = protocol.states.PLAY;
  installResilientDeserializer(client, { version, state: "play", direction });
  const packets: Array<{ data: unknown; meta: Record<string, unknown>; raw: Buffer }> = [];
  const errors: Error[] = [];
  const emitter = client as unknown as {
    on(event: string, listener: (...args: any[]) => void): void;
    deserializer: { write(buffer: Buffer): void };
  };
  emitter.on("packet", (data: unknown, meta: Record<string, unknown>, raw: Buffer) => {
    packets.push({ data, meta, raw: Buffer.from(raw) });
  });
  emitter.on("error", (error: Error) => errors.push(error));
  return { client: emitter, packets, errors };
}

function keepAlivePacket(version = "1.20.4") {
  const serializer = protocol.createSerializer({
    isServer: true,
    version,
    state: protocol.states.PLAY,
    customPackets: undefined,
  });
  return Buffer.from(
    serializer.createPacketBuffer({ name: "keep_alive", params: { keepAliveId: 123n } }),
  );
}

describe("resilient packet parsing", () => {
  test("maps known ids and names unknown ones deterministically", () => {
    expect(packetNameForId("1.20.4", "play", "incoming", 0x24)).toBe("keep_alive");
    expect(packetNameForId("1.20.4", "play", "incoming", 0x18)).toBe("custom_payload");
    expect(packetNameForId("1.20.4", "play", "incoming", 0x7f)).toBeNull();
    expect(unknownPacketName(0x7f)).toBe("unknown_packet_0x7f");
    expect(unknownPacketName(0)).toBe("unknown_packet_0x00");
  });

  test("turns an unknown packet id into an invalid packet and keeps reading", () => {
    withWarningSpy((warnings) => {
      const { client, packets, errors } = parserClient("incoming");
      const unknown = Buffer.from("7fdeadbeef", "hex");
      client.deserializer.write(unknown);

      expect(errors).toEqual([]);
      expect(packets).toHaveLength(1);
      const packet = packets[0]!;
      expect(packet.meta.name).toBe("unknown_packet_0x7f");
      expect(packet.meta.state).toBe("play");
      expect(packet.meta.invalid).toBe(true);
      expect(packet.raw.equals(unknown)).toBe(true);
      expect(packet.data).toMatchObject({
        invalid: true,
        packetId: "0x7f",
        rawLength: 5,
      });
      expect((packet.data as { diagnostic: string }).diagnostic).toContain(
        "Unknown packet id 0x7f",
      );
      expect(getInvalidPacketMetadata(packet.data)).toMatchObject({
        reason: "unknown_packet_id",
        packetId: 0x7f,
        rawLength: 5,
      });
      expect(
        warnings.some((line) => line.includes("Protocol diagnostic") && line.includes("0x7f")),
      ).toBe(true);

      const valid = keepAlivePacket();
      client.deserializer.write(valid);
      expect(errors).toEqual([]);
      expect(packets).toHaveLength(2);
      expect(packets[1]!.meta.name).toBe("keep_alive");
      expect(packets[1]!.meta.invalid).toBeUndefined();
      expect(getInvalidPacketMetadata(packets[1]!.data)).toBeUndefined();
    });
  });

  test("keeps the real name and forwards raw bytes for a malformed known packet", () => {
    withWarningSpy((warnings) => {
      const { client, packets, errors } = parserClient("incoming");
      const malformed = Buffer.from("2401", "hex");
      client.deserializer.write(malformed);

      expect(errors).toEqual([]);
      expect(packets).toHaveLength(1);
      const packet = packets[0]!;
      expect(packet.meta.name).toBe("keep_alive");
      expect(packet.meta.invalid).toBe(true);
      expect(packet.raw.equals(malformed)).toBe(true);
      const metadata = getInvalidPacketMetadata(packet.data);
      expect(metadata).toMatchObject({
        reason: "decode_error",
        packetId: 0x24,
        rawLength: 2,
      });
      expect(metadata?.diagnostic).toContain("keep_alive");
      expect(metadata?.diagnostic).toContain("raw bytes forwarded unchanged");
      expect((packet.data as { diagnostic: string }).diagnostic).toContain(
        "unexpected end of packet body",
      );
      expect(warnings.some((line) => line.includes("Could not decode keep_alive"))).toBe(true);
    });
  });

  test("flags trailing bytes while preserving decoded fields and continuing", () => {
    withWarningSpy((warnings) => {
      const { client, packets, errors } = parserClient("incoming");
      const valid = keepAlivePacket();
      const trailing = Buffer.concat([valid, Buffer.from([0xaa, 0xbb])]);
      client.deserializer.write(trailing);

      expect(errors).toEqual([]);
      expect(packets).toHaveLength(1);
      const packet = packets[0]!;
      expect(packet.meta.name).toBe("keep_alive");
      expect(packet.meta.invalid).toBe(true);
      expect(packet.raw.equals(trailing)).toBe(true);
      // NMP's compiled i64 reader returns a BigInt-compatible array wrapper.
      expect(String((packet.data as { keepAliveId: unknown }).keepAliveId)).toBe("123");
      expect(getInvalidPacketMetadata(packet.data)).toMatchObject({
        reason: "trailing_bytes",
        packetId: 0x24,
        rawLength: trailing.length,
      });
      expect(warnings.some((line) => line.includes("2 trailing"))).toBe(true);

      client.deserializer.write(valid);
      expect(packets).toHaveLength(2);
      expect(packets[1]!.meta.invalid).toBeUndefined();
      expect(packets[1]!.raw.equals(valid)).toBe(true);
    });
  });

  test("keeps continuation bits in raw bytes when decoding top-bit arrays", () => {
    const validHex = "64028001e70600008101970a00000501ba070000";
    const valid = Buffer.from(validHex, "hex");
    const { client, packets, errors } = parserClient("incoming", "1.21.11");
    client.deserializer.write(valid);

    expect(errors).toEqual([]);
    expect(packets).toHaveLength(1);
    const packet = packets[0]!;
    expect(packet.meta.name).toBe("entity_equipment");
    expect(packet.meta.invalid).toBeUndefined();
    expect(packet.raw.toString("hex")).toBe(validHex);
    expect(valid.toString("hex")).toBe(validHex);
    const data = packet.data as {
      entityId: number;
      equipments: Array<{ slot: number; item: { itemId: number } }>;
    };
    expect(data.entityId).toBe(2);
    expect(data.equipments.map((entry) => entry.slot)).toEqual([0, 1, 5]);
    expect(data.equipments.map((entry) => entry.item.itemId)).toEqual([871, 1303, 954]);
  });

  test("parses serverbound packets with the outgoing direction", () => {
    withWarningSpy(() => {
      const { client, packets, errors } = parserClient("outgoing");
      const unknown = Buffer.from("7f010203", "hex");
      client.deserializer.write(unknown);
      expect(errors).toEqual([]);
      expect(packets).toHaveLength(1);
      expect(packets[0]!.meta.name).toBe("unknown_packet_0x7f");
      expect(packets[0]!.raw.equals(unknown)).toBe(true);
    });
  });
});

describe("packet round-trip validation", () => {
  const base = {
    version: "1.20.4",
    state: "play" as const,
    direction: "incoming" as const,
    name: "keep_alive",
    data: { keepAliveId: 123n },
  };

  test("accepts byte-identical decoded packets without a diagnostic", () => {
    withWarningSpy((warnings) => {
      const raw = keepAlivePacket();
      const result = validateStoredPacket({ ...base, raw });
      expect(result).toEqual({
        validity: "valid",
        reason: "valid",
        rawBytes: raw.length,
        encodedBytes: raw.length,
      });
      expect(warnings).toEqual([]);
    });
  });

  test("accepts codec-enriched custom payload data", () => {
    withWarningSpy((warnings) => {
      const serializer = protocol.createSerializer({
        isServer: true,
        version: "1.20.4",
        state: protocol.states.PLAY,
        customPackets: undefined,
      });
      const raw = Buffer.from(
        serializer.createPacketBuffer({
          name: "custom_payload",
          params: { channel: "minecraft:brand", data: Buffer.from([3, 0x61, 0x62, 0x63]) },
        }),
      );
      const result = validateStoredPacket({
        ...base,
        name: "custom_payload|minecraft:brand",
        raw,
        data: {
          channel: "minecraft:brand",
          data: Buffer.from([3, 0x61, 0x62, 0x63]),
          decoded: { brand: "abc" },
          codec: { id: "builtin:minecraft-brand", status: "ok" },
        },
      });
      expect(result.validity).toBe("valid");
      expect(warnings).toEqual([]);
    });
  });

  test("flags round-trip mismatches, encode failures, and immediate invalid packets", () => {
    withWarningSpy((warnings) => {
      const raw = keepAlivePacket();
      const mutated = Buffer.from(raw);
      mutated[mutated.length - 1] = 0x7c;
      const mismatch = validateStoredPacket({ ...base, raw: mutated });
      expect(mismatch.validity).toBe("invalid");
      expect(mismatch.reason).toBe("round_trip_mismatch");
      expect(mismatch.firstDifference).toBe(raw.length - 1);
      expect(mismatch.diagnostic).toContain("Re-encoded keep_alive differs");
      expect(warnings.some((line) => line.includes("Re-encoded keep_alive differs"))).toBe(true);

      const failingData = {};
      Object.defineProperty(failingData, "keepAliveId", {
        enumerable: true,
        get() {
          throw new Error("boom");
        },
      });
      const encodeFailure = validateStoredPacket({ ...base, raw, data: failingData });
      expect(encodeFailure.validity).toBe("invalid");
      expect(encodeFailure.reason).toBe("encode_error");
      expect(encodeFailure.diagnostic).toContain("Could not re-encode keep_alive");
      expect(warnings.some((line) => line.includes("Could not re-encode"))).toBe(true);

      const immediate = validateStoredPacket({
        ...base,
        raw,
        validity: "invalid",
        diagnostic: "decode failed",
      });
      expect(immediate).toMatchObject({
        validity: "invalid",
        reason: "decode_error",
        diagnostic: "decode failed",
        rawBytes: raw.length,
      });
    });
  });

  test("PacketStore caches lazy validation and keeps it out of summaries", () => {
    withWarningSpy(() => {
      const store = new PacketStore({ batchDelayMs: 1000 });
      const raw = keepAlivePacket();
      const summary = store.add({
        direction: "incoming",
        state: "play",
        version: "1.20.4",
        packetId: 0x24,
        name: "keep_alive",
        data: { keepAliveId: 123n },
        raw,
        timestamp: 1,
      });
      expect(store.getSummaries()[0]).not.toHaveProperty("validation");
      expect(store.getSummaries()[0]).not.toHaveProperty("validationResolved");
      const detail = store.getDetail(summary.id);
      expect(detail?.validation).toMatchObject({ validity: "valid", reason: "valid" });
      expect(store.getValidation(summary.id)).toBe(detail?.validation ?? null);

      const invalidSummary = store.add({
        direction: "incoming",
        state: "play",
        version: "1.20.4",
        packetId: 0x7f,
        name: "unknown_packet_0x7f",
        validity: "invalid",
        diagnostic: "Unknown packet id 0x7f",
        validation: {
          validity: "invalid",
          reason: "unknown_packet_id",
          diagnostic: "Unknown packet id 0x7f",
          rawBytes: 5,
        },
        data: { invalid: true, diagnostic: "Unknown packet id 0x7f" },
        raw: Buffer.from("7fdeadbeef", "hex"),
        timestamp: 2,
      });
      expect(invalidSummary).toMatchObject({
        validity: "invalid",
        diagnostic: "Unknown packet id 0x7f",
      });
      const invalidDetail = store.getDetail(invalidSummary.id);
      expect(invalidDetail?.validation).toMatchObject({
        validity: "invalid",
        reason: "unknown_packet_id",
      });
      store.dispose();
    });
  });
});

describe("live proxy resilience", () => {
  test("forwards unknown/malformed frames to the client, flags them invalid, and keeps the session alive", async () => {
    const root = makeTempDir("resilience");
    cleanups.push(root);
    const dataDir = join(root, "data");
    const outbound: OutboundMessage[] = [];
    const service = new AppService({
      dataDir,
      downloadsDir: join(root, "downloads"),
      emit: (message) => outbound.push(message),
      now: () => 1_700_000_000_000,
      joinServerFactory: () => ({
        join(_token, _profile, _serverId, _secret, _publicKey, callback) {
          callback(null);
        },
      }),
    });
    const account = service.addOfflineAccount("Tester");
    if (!account.ok) throw new Error("account setup failed");

    const { client, serverClient } = await startBackendProxy({ service, openBackends: backends });
    const writer = serverClient as unknown as {
      write(name: string, data: unknown): void;
      writeRaw(buffer: Buffer): void;
    };

    const received: Buffer[] = [];
    const rawSocket = (
      client as unknown as {
        socket: { on(event: string, listener: (chunk: Buffer) => void): void };
      }
    ).socket;
    rawSocket.on("data", (chunk: Buffer) => received.push(Buffer.from(chunk)));
    const clientPackets: string[] = [];
    client.on("packet", (_data: unknown, meta: { name: string }) => {
      clientPackets.push(meta.name);
    });

    await withWarningSpyAsync(async (warnings) => {
      const unknownPayload = Buffer.from("7fdeadbeef", "hex");
      writer.writeRaw(unknownPayload);
      await waitUntil(
        () =>
          outbound.some(
            (message) =>
              message.type === "packetsAdded" &&
              message.payload.packets.some((packet) => packet.name === "unknown_packet_0x7f"),
          ),
        8000,
        "captured unknown packet",
      );
      await waitUntil(
        () => Buffer.concat(received).includes(unknownPayload),
        5000,
        "unknown raw payload forwarded to client",
      );

      const added = outbound
        .filter((message) => message.type === "packetsAdded")
        .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []));
      const unknown = added.find((packet) => packet.name === "unknown_packet_0x7f");
      expect(unknown).toMatchObject({
        packetId: 0x7f,
        validity: "invalid",
        length: unknownPayload.length,
      });
      expect(unknown?.diagnostic).toContain("Unknown packet id 0x7f");

      const detail = service.getPacketDetail(unknown!.id);
      expect(detail.ok).toBe(true);
      if (detail.ok) {
        expect(detail.data.detail?.validation).toMatchObject({
          validity: "invalid",
          reason: "unknown_packet_id",
          rawBytes: unknownPayload.length,
        });
        expect(detail.data.detail?.preview.rawHex).toBe(unknownPayload.toString("hex"));
        expect(detail.data.detail?.preview.json).toContain('"invalid": true');
        expect(detail.data.detail?.preview.json).toContain("Unknown packet id 0x7f");
      }

      const malformedPayload = Buffer.from("2401", "hex");
      received.length = 0;
      writer.writeRaw(malformedPayload);
      await waitUntil(
        () =>
          outbound.some(
            (message) =>
              message.type === "packetsAdded" &&
              message.payload.packets.some(
                (packet) => packet.name === "keep_alive" && packet.validity === "invalid",
              ),
          ),
        8000,
        "captured malformed keep_alive",
      );
      await waitUntil(
        () => Buffer.concat(received).includes(malformedPayload),
        5000,
        "malformed raw payload forwarded to client",
      );
      const allAdded = outbound
        .filter((message) => message.type === "packetsAdded")
        .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []));
      const malformed = allAdded.find(
        (packet) => packet.name === "keep_alive" && packet.validity === "invalid",
      );
      expect(malformed).toBeDefined();
      expect(malformed?.diagnostic).toContain("keep_alive");
      expect(malformed?.diagnostic).toContain("0x24");
      const malformedDetail = service.getPacketDetail(malformed!.id);
      expect(malformedDetail.ok).toBe(true);
      if (malformedDetail.ok) {
        expect(malformedDetail.data.detail?.validation?.reason).toBe("decode_error");
        expect(malformedDetail.data.detail?.preview.rawHex).toBe(malformedPayload.toString("hex"));
      }

      expect(
        warnings.some((line) => line.includes("Unknown packet id 0x7f")) &&
          warnings.some((line) => line.includes("Could not decode keep_alive")),
      ).toBe(true);

      // Session is still alive and normal packets continue to decode and relay.
      const keepAliveBefore = clientPackets.filter((name) => name === "keep_alive").length;
      writer.write("keep_alive", { keepAliveId: 424242n });
      await waitUntil(
        () => clientPackets.filter((name) => name === "keep_alive").length > keepAliveBefore,
        5000,
        "valid keep_alive after invalid packets",
      );
      expect(service.getProxyState().sessionActive).toBe(true);
      expect(
        service.getBootstrap().packets.filter((packet) => packet.validity === "invalid").length,
      ).toBeGreaterThanOrEqual(2);
      const invalidSearch = service.searchPackets("invalid");
      expect(invalidSearch.ok).toBe(true);
      if (invalidSearch.ok) {
        expect(invalidSearch.data.matches.map((match) => match.id)).toEqual(
          expect.arrayContaining([unknown!.id, malformed!.id]),
        );
      }

      // Client -> server direction uses the same resilient parser and relay.
      const backendReceived: Buffer[] = [];
      (
        serverClient as unknown as {
          socket: { on(event: string, listener: (chunk: Buffer) => void): void };
        }
      ).socket.on("data", (chunk: Buffer) => backendReceived.push(Buffer.from(chunk)));
      const outgoingUnknown = Buffer.from("7fcafebabe", "hex");
      (client as unknown as { writeRaw(buffer: Buffer): void }).writeRaw(outgoingUnknown);
      await waitUntil(
        () =>
          outbound.some(
            (message) =>
              message.type === "packetsAdded" &&
              message.payload.packets.some(
                (packet) =>
                  packet.direction === "outgoing" &&
                  packet.name === "unknown_packet_0x7f" &&
                  packet.validity === "invalid",
              ),
          ),
        8000,
        "captured outgoing unknown packet",
      );
      await waitUntil(
        () => Buffer.concat(backendReceived).includes(outgoingUnknown),
        5000,
        "outgoing unknown raw payload forwarded to server",
      );
      const outgoingSummary = service
        .getBootstrap()
        .packets.find(
          (packet) => packet.direction === "outgoing" && packet.name === "unknown_packet_0x7f",
        );
      expect(outgoingSummary).toBeDefined();
      const outgoingDetail = service.getPacketDetail(outgoingSummary!.id);
      expect(outgoingDetail.ok).toBe(true);
      if (outgoingDetail.ok) {
        expect(outgoingDetail.data.detail?.validation?.reason).toBe("unknown_packet_id");
        expect(outgoingDetail.data.detail?.preview.rawHex).toBe(outgoingUnknown.toString("hex"));
      }
      expect(service.getProxyState().sessionActive).toBe(true);
    });

    client.end();
    await service.stopListening();
    await service.dispose();
  });
});
