import { describe, expect, test } from "bun:test";
import {
  buildSavedPacketDocument,
  packetsToCaptureArchive,
  resolveCaptureSession,
  sessionFromPackets,
} from "@/main/app/capture/captureTransferHelpers";
import type { CaptureArchivePacket, CaptureFileSession } from "@/main/capture/archive/captureFile";
import type { StoredPacket } from "@/main/capture/PacketStore";

function stored(overrides: Partial<StoredPacket> & Pick<StoredPacket, "id">): StoredPacket {
  return {
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 9,
    timestamp: 1_000,
    raw: Buffer.from([0x26, 1, 2, 3]),
    data: { id: 7 },
    ...overrides,
  };
}

function archivePacket(
  overrides: Partial<CaptureArchivePacket> & Pick<CaptureArchivePacket, "version" | "timestamp">,
): CaptureArchivePacket {
  return {
    direction: "incoming",
    state: "play",
    packetId: 0x26,
    name: "keep_alive",
    provenance: { kind: "relayed" },
    length: 4,
    raw: Buffer.from([0x26, 1, 2, 3]),
    data: {},
    ...overrides,
  };
}

describe("capture transfer helpers", () => {
  test("copies stored packets into archive rows and strips metadata-only payloads", () => {
    const [full, metadataOnly] = packetsToCaptureArchive([
      stored({
        id: 1,
        channel: "mod:test",
        codec: { id: "mod:test", label: "Test", source: "custom", status: "ok" },
      }),
      stored({
        id: 2,
        metadataOnly: true,
        raw: Buffer.from([1, 2]),
        data: { secret: true },
        length: 2,
      }),
    ]);

    expect(full?.raw).toEqual(Buffer.from([0x26, 1, 2, 3]));
    expect(full?.channel).toBe("mod:test");
    expect(full?.codec?.id).toBe("mod:test");
    expect(metadataOnly?.metadataOnly).toBe(true);
    expect(metadataOnly?.raw).toEqual(Buffer.alloc(0));
    expect(metadataOnly?.data).toBeNull();
    expect(metadataOnly?.length).toBe(2);
  });

  test("derives session metadata from the first packet and earliest timestamp", () => {
    const packets = [
      archivePacket({ version: "1.21", timestamp: 80 }),
      archivePacket({ version: "1.20.4", timestamp: 40 }),
    ];
    expect(sessionFromPackets(packets)).toEqual({
      version: "1.21",
      targetHost: "",
      targetPort: 0,
      startedAt: 40,
    });
    expect(sessionFromPackets([])).toEqual({
      version: "",
      targetHost: "",
      targetPort: 0,
      startedAt: 0,
    });
  });

  test("prefers known live session metadata and falls back to packets", () => {
    const packets = [
      archivePacket({ version: "1.20.4", timestamp: 200 }),
      archivePacket({ version: "1.20.4", timestamp: 150 }),
    ];
    const known: CaptureFileSession = {
      version: "1.20.4",
      targetHost: "play.example",
      targetPort: 25565,
      startedAt: 10,
    };

    expect(resolveCaptureSession(packets, known)).toEqual(known);
    expect(resolveCaptureSession(packets, null)).toEqual({
      version: "1.20.4",
      targetHost: "",
      targetPort: 0,
      startedAt: 150,
    });
  });

  test("builds the standalone saved-packet document", () => {
    const packet = stored({
      id: 4,
      packetId: 0x0a,
      timestamp: 1_700_000_000_000,
      data: { count: 5n, omitted: undefined },
      raw: Buffer.from([0x0a, 0xff]),
    });

    expect(buildSavedPacketDocument(packet, 1_700_000_000_500)).toEqual({
      format: "cheese-packet@1",
      savedAt: new Date(1_700_000_000_500).toISOString(),
      packet: {
        id: 4,
        direction: "incoming",
        state: "play",
        version: "1.20.4",
        packetId: "0x0a",
        name: "keep_alive",
        provenance: { kind: "relayed" },
        length: 9,
        timestamp: new Date(1_700_000_000_000).toISOString(),
      },
      decoded: { count: "5" },
      rawHex: "0aff",
    });
  });
});
