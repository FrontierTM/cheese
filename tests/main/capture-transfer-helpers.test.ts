import { describe, expect, test } from "bun:test";
import {
  buildCaptureFileSessions,
  buildSavedPacketDocument,
  packetsToCaptureArchive,
  remapImportedSessions,
} from "@/main/app/capture/captureTransferHelpers";
import type { CaptureArchivePacket, CaptureFileSession } from "@/main/capture/archive/captureFile";
import type { StoredPacket } from "@/main/capture/PacketStore";

function stored(overrides: Partial<StoredPacket> & Pick<StoredPacket, "id">): StoredPacket {
  return {
    sessionId: 1,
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
  overrides: Partial<CaptureArchivePacket> &
    Pick<CaptureArchivePacket, "sessionId" | "version" | "timestamp">,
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

  test("merges known sessions with first-seen archive metadata", () => {
    const packets = [
      archivePacket({ sessionId: 2, version: "1.21", timestamp: 80 }),
      archivePacket({ sessionId: 1, version: "1.20.4", timestamp: 200 }),
      archivePacket({ sessionId: 2, version: "1.20.4", timestamp: 40 }),
      archivePacket({ sessionId: 1, version: "1.20.4", timestamp: 150 }),
    ];
    const known = new Map<number, CaptureFileSession>([
      [
        1,
        { id: 1, version: "1.20.4", targetHost: "play.example", targetPort: 25565, startedAt: 10 },
      ],
    ]);

    expect(buildCaptureFileSessions(packets, known)).toEqual([
      {
        id: 1,
        version: "1.20.4",
        targetHost: "play.example",
        targetPort: 25565,
        startedAt: 10,
      },
      {
        id: 2,
        version: "1.21",
        targetHost: "",
        targetPort: 0,
        startedAt: 40,
      },
    ]);
  });

  test("re-keys imported sessions in first-seen packet order", () => {
    const sourceSessions: CaptureFileSession[] = [
      {
        id: 10,
        version: "1.20.4",
        targetHost: "old.example",
        targetPort: 25565,
        startedAt: 100,
        endedAt: 200,
      },
    ];
    const sourcePackets = [
      archivePacket({ sessionId: 10, version: "1.20.4", timestamp: 150 }),
      archivePacket({ sessionId: 20, version: "1.21", timestamp: 50 }),
      archivePacket({ sessionId: 10, version: "1.20.4", timestamp: 120 }),
    ];
    let nextId = 100;
    const { mapping, sessions } = remapImportedSessions(
      sourceSessions,
      sourcePackets,
      () => ++nextId,
    );

    expect([...mapping.entries()]).toEqual([
      [10, 101],
      [20, 102],
    ]);
    expect([...sessions.entries()]).toEqual([
      [
        101,
        {
          id: 101,
          version: "1.20.4",
          targetHost: "old.example",
          targetPort: 25565,
          startedAt: 100,
          endedAt: 200,
        },
      ],
      [
        102,
        {
          id: 102,
          version: "1.21",
          targetHost: "",
          targetPort: 0,
          startedAt: 50,
        },
      ],
    ]);
  });

  test("builds the standalone saved-packet document", () => {
    const packet = stored({
      id: 4,
      sessionId: 3,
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
        sessionId: 3,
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
