import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  countMcprOmissions,
  isMcprRecordablePacket,
  mcprOmissionReason,
  readCaptureExportInput,
  readCaptureImportInput,
  summarizeMcprReplay,
} from "@shared/contracts/captureFiles";
import {
  captureExportBaseName,
  EXPORT_FILE_BASE_NAME_MAX_LENGTH,
  MAX_EXPORT_DIRECTORY_LENGTH,
  MAX_EXPORT_TEXT_BYTES,
  packetExportBaseName,
  readExportDirectoryField,
  readExportTextFileInput,
  replayExportBaseName,
} from "@shared/contracts/exports";
import type { PacketSummary, ProtocolState } from "@shared/contracts/models";
import type mc from "minecraft-protocol";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import {
  buildCaptureFile,
  type CaptureArchivePacket,
  CaptureFileError,
  type CaptureFileSession,
  decodeCaptureData,
  encodeCaptureData,
  parseCaptureFile,
} from "@/main/capture/archive/captureFile";
import { buildMcprReplay, parseMcprReplay } from "@/main/capture/archive/mcpr";
import { readZip, writeZip } from "@/main/capture/archive/zip";
import { loadVersionData, protocol } from "@/main/protocol/catalog";
import { delay, makeTempDir, removeDir, waitUntil } from "../support/helpers";
import { startBackendProxy } from "../support/testResources";

const cleanups: string[] = [];
const openBackends: Array<ReturnType<typeof mc.createServer>> = [];

afterEach(async () => {
  while (openBackends.length > 0) {
    const backend = openBackends.pop();
    try {
      backend?.close();
    } catch {
      // already closed
    }
  }
  await delay(30);
  while (cleanups.length > 0) {
    const dir = cleanups.pop();
    if (dir) removeDir(dir);
  }
});

function makeTemp(prefix: string): string {
  const dir = makeTempDir(prefix);
  cleanups.push(dir);
  return dir;
}

function nmpState(state: "login" | "configuration" | "play" | "status" | "handshaking") {
  switch (state) {
    case "login":
      return protocol.states.LOGIN;
    case "configuration":
      return protocol.states.CONFIGURATION;
    case "play":
      return protocol.states.PLAY;
    case "status":
      return protocol.states.STATUS;
    case "handshaking":
      return protocol.states.HANDSHAKING;
  }
}

function makePacket(
  version: string,
  state: "login" | "configuration" | "play",
  name: string,
  params: Record<string, unknown>,
  direction: "incoming" | "outgoing" = "incoming",
): { raw: Buffer; data: unknown } {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  const isServer = direction === "incoming";
  const serializer = protocol.createSerializer({
    isServer,
    version: codecVersion,
    state: nmpState(state),
    customPackets: undefined,
  });
  const raw = Buffer.from(serializer.createPacketBuffer({ name, params }));
  const deserializer = protocol.createDeserializer({
    isServer: !isServer,
    version: codecVersion,
    state: nmpState(state),
    customPackets: undefined,
  });
  const parsed = deserializer.parsePacketBuffer(raw) as { data?: { params?: unknown } };
  return { raw, data: parsed.data?.params };
}

interface TestPacketOverrides {
  direction?: "incoming" | "outgoing";
  state?: ProtocolState;
  version?: string;
  packetId?: number;
  name?: string;
  channel?: string;
  codec?: CaptureArchivePacket["codec"];
  validity?: "valid" | "invalid";
  diagnostic?: string;
  length?: number;
  timestamp?: number;
  metadataOnly?: boolean;
  raw?: Buffer;
  data?: unknown;
}

function testPacket(overrides: TestPacketOverrides = {}): CaptureArchivePacket {
  const raw = overrides.raw ?? Buffer.from([0x00, 0x01, 0x02]);
  return {
    direction: overrides.direction ?? "incoming",
    state: overrides.state ?? "play",
    version: overrides.version ?? "1.20.4",
    packetId: overrides.packetId ?? 0x24,
    name: overrides.name ?? "keep_alive",
    ...(overrides.channel ? { channel: overrides.channel } : {}),
    ...(overrides.codec ? { codec: overrides.codec } : {}),
    provenance: { kind: "relayed" },
    ...(overrides.validity ? { validity: overrides.validity } : {}),
    ...(overrides.diagnostic ? { diagnostic: overrides.diagnostic } : {}),
    length: overrides.length ?? raw.length,
    timestamp: overrides.timestamp ?? 1_700_000_000_000,
    ...(overrides.metadataOnly ? { metadataOnly: true } : {}),
    raw: overrides.metadataOnly ? Buffer.alloc(0) : raw,
    data: overrides.metadataOnly ? null : (overrides.data ?? { keepAliveId: 123n }),
  };
}

function summaryOf(
  overrides: Partial<PacketSummary> & Pick<PacketSummary, "id" | "name">,
): PacketSummary {
  return {
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x24,
    provenance: { kind: "relayed" },
    length: 8,
    timestamp: overrides.id,
    ...overrides,
  };
}

function setupApp(
  rootName = "capture-app",
  now: () => number = () => 1_700_000_000_000,
  outbound?: OutboundMessage[],
) {
  const root = makeTemp(rootName);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: (message) => outbound?.push(message),
    now,
    configWatchIntervalMs: 0,
  });
  return { root, dataDir, downloadsDir, service };
}

describe("capture transfer classification and validation", () => {
  test("classifies ReplayMod-exportable packets and summarizes the capture", () => {
    const incomingLogin = summaryOf({ id: 1, name: "success", state: "login" });
    const encryption = summaryOf({
      id: 2,
      name: "encryption_begin",
      state: "login",
    });
    const outgoing = {
      ...summaryOf({ id: 3, name: "keep_alive" }),
      direction: "outgoing" as const,
    };
    const metadata = summaryOf({
      id: 4,
      name: "keep_alive",
      metadataOnly: true,
    });
    const status = summaryOf({ id: 5, name: "response", state: "status" });
    const play = summaryOf({ id: 6, name: "keep_alive", version: "1.21.4" });

    expect(mcprOmissionReason(incomingLogin)).toBeNull();
    expect(mcprOmissionReason(encryption)).toBe("login_handshake");
    expect(mcprOmissionReason(outgoing)).toBe("outgoing");
    expect(mcprOmissionReason(metadata)).toBe("metadata_only");
    expect(mcprOmissionReason(status)).toBe("state");
    expect(isMcprRecordablePacket(play)).toBe(true);

    const summary = summarizeMcprReplay([
      incomingLogin,
      encryption,
      outgoing,
      metadata,
      status,
      play,
    ]);
    expect(summary).toMatchObject({
      version: "1.20.4",
      totalPackets: 6,
      recordablePackets: 2,
      omittedPackets: 4,
      omittedOutgoing: 1,
      omittedMetadataOnly: 1,
      omittedOtherState: 1,
      omittedLoginHandshake: 1,
    });
    expect(summarizeMcprReplay([])).toBeNull();
    expect(countMcprOmissions([incomingLogin, encryption, outgoing, metadata, status])).toEqual({
      outgoing: 1,
      metadataOnly: 1,
      otherState: 1,
      loginHandshake: 1,
    });
  });

  test("validates export/import request shapes", () => {
    expect(readCaptureExportInput({ format: "cheese" })).toEqual({
      ok: true,
      input: { format: "cheese" },
    });
    expect(
      readCaptureExportInput({ format: "cheese", directory: "  C:\\Exports\\Cheese  " }),
    ).toEqual({
      ok: true,
      input: { format: "cheese", directory: "C:\\Exports\\Cheese" },
    });
    expect(readCaptureExportInput({ format: "mcpr", directory: "/home/tester/exports" })).toEqual({
      ok: true,
      input: { format: "mcpr", directory: "/home/tester/exports" },
    });
    expect(readCaptureExportInput({ format: "mcpr" })).toEqual({
      ok: true,
      input: { format: "mcpr" },
    });
    expect(readCaptureExportInput({ format: "cheese", directory: "relative/folder" })).toEqual({
      ok: false,
      message:
        "Enter an absolute folder path, or leave it blank to use Downloads/Cheese. Relative paths aren't supported.",
    });
    const invalidDirectory = readCaptureExportInput({ format: "cheese", directory: 42 });
    expect(invalidDirectory.ok).toBe(false);
    if (!invalidDirectory.ok) expect(invalidDirectory.message).toContain("folder path");
    expect(readCaptureExportInput({ format: "zip" })).toEqual({
      ok: false,
      message: "Choose Cheese capture or ReplayMod replay as the export format.",
    });
    expect(readCaptureImportInput({ path: "  C:\\caps\\a.cheese  ", mode: "replace" })).toEqual({
      ok: true,
      input: { path: "C:\\caps\\a.cheese", mode: "replace" },
    });
    expect(readCaptureImportInput({ path: "", mode: "append" })).toEqual({
      ok: false,
      message: "The capture file path is invalid.",
    });
    expect(readCaptureImportInput({ path: "a.cheese", mode: "merge" })).toEqual({
      ok: false,
      message: "Choose Append or Replace for the import mode.",
    });
  });

  test("validates export folders, text exports, and suggested filenames", () => {
    expect(readExportDirectoryField(undefined)).toEqual({ ok: true, directory: null });
    expect(readExportDirectoryField(null)).toEqual({ ok: true, directory: null });
    expect(readExportDirectoryField("   ")).toEqual({ ok: true, directory: null });
    expect(readExportDirectoryField("C:\\Exports")).toEqual({
      ok: true,
      directory: "C:\\Exports",
    });
    expect(readExportDirectoryField("C:/Exports")).toEqual({
      ok: true,
      directory: "C:/Exports",
    });
    expect(readExportDirectoryField("/home/tester/exports")).toEqual({
      ok: true,
      directory: "/home/tester/exports",
    });
    expect(readExportDirectoryField("~")).toEqual({ ok: true, directory: "~" });
    expect(readExportDirectoryField("~/Desktop")).toEqual({
      ok: true,
      directory: "~/Desktop",
    });
    expect(readExportDirectoryField("\\\\server\\share\\exports")).toEqual({
      ok: true,
      directory: "\\\\server\\share\\exports",
    });
    expect(readExportDirectoryField("exports")).toEqual({
      ok: false,
      message:
        "Enter an absolute folder path, or leave it blank to use Downloads/Cheese. Relative paths aren't supported.",
    });
    expect(readExportDirectoryField("C:relative").ok).toBe(false);
    expect(readExportDirectoryField("C:\\bad\nfolder").ok).toBe(false);
    expect(readExportDirectoryField("C:\\bad\0folder").ok).toBe(false);
    expect(readExportDirectoryField(`C:\\${"a".repeat(MAX_EXPORT_DIRECTORY_LENGTH)}`).ok).toBe(
      false,
    );
    expect(readExportDirectoryField(42).ok).toBe(false);

    const validText = readExportTextFileInput({
      baseName: "filters-20261225-120000",
      extension: "json",
      content: '{"format":"cheese-filters@1"}\n',
      directory: "C:\\Exports",
    });
    expect(validText).toEqual({
      ok: true,
      input: {
        baseName: "filters-20261225-120000",
        extension: "json",
        content: '{"format":"cheese-filters@1"}\n',
        directory: "C:\\Exports",
      },
    });
    expect(
      readExportTextFileInput({ baseName: "report", extension: "md", content: "# Report\n" }),
    ).toEqual({
      ok: true,
      input: { baseName: "report", extension: "md", content: "# Report\n" },
    });
    expect(
      readExportTextFileInput({
        baseName: "notes",
        extension: "txt",
        content: "hello",
        directory: "relative",
      }).ok,
    ).toBe(false);
    for (const baseName of [
      "",
      "   ",
      "nested/file",
      "nested\\file",
      "bad:name",
      "trailing.",
      "CON",
      "nul.json",
      "a".repeat(EXPORT_FILE_BASE_NAME_MAX_LENGTH + 1),
    ]) {
      expect(readExportTextFileInput({ baseName, extension: "json", content: "{}" }).ok).toBe(
        false,
      );
    }
    for (const bad of [
      null,
      [],
      "text",
      { baseName: "ok", extension: "exe", content: "x" },
      { baseName: "ok", extension: "json", content: 5 },
      { baseName: "ok", extension: "json", content: "x".repeat(MAX_EXPORT_TEXT_BYTES + 1) },
    ]) {
      expect(readExportTextFileInput(bad).ok).toBe(false);
    }

    expect(captureExportBaseName(0)).toBe("capture-19700101-000000");
    expect(replayExportBaseName("1.21.4", 1_700_000_000_000)).toBe("replay-1-21-4-20231114-221320");
    expect(replayExportBaseName("weird version", 0)).toBe("replay-weird-version-19700101-000000");
    expect(packetExportBaseName(7, "keep_alive")).toBe("packet-00007-keep_alive");
    expect(packetExportBaseName(8, "custom_payload|mod:channel")).toBe(
      "packet-00008-custom_payload-mod-channel",
    );
    expect(packetExportBaseName(9, "!!!")).toBe("packet-00009-packet");
  });
});

describe("structured capture data codec", () => {
  test("round-trips BigInt, binary bytes, special numbers and tagged-looking objects", () => {
    const value = {
      big: 12345678901234567890n,
      negative: -7n,
      bytes: Buffer.from([0, 1, 2, 250, 255]),
      nested: [
        undefined,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        -0,
        new Date("2026-01-02T03:04:05.000Z"),
      ],
      map: new Map<unknown, unknown>([["a", 1n]]),
      set: new Set([1, "two"]),
      __cheeseType: "not-a-tag",
      "weird key": { value: true },
    };
    const encoded = encodeCaptureData(value);
    const decoded = decodeCaptureData(JSON.parse(JSON.stringify(encoded))) as typeof value;
    expect(decoded.big).toBe(12345678901234567890n);
    expect(decoded.negative).toBe(-7n);
    expect(Buffer.isBuffer(decoded.bytes)).toBe(true);
    expect([...decoded.bytes]).toEqual([0, 1, 2, 250, 255]);
    expect(decoded.nested[0]).toBeUndefined();
    expect(Number.isNaN(decoded.nested[1])).toBe(true);
    expect(decoded.nested[2]).toBe(Number.POSITIVE_INFINITY);
    expect(Object.is(decoded.nested[3], -0)).toBe(true);
    expect(decoded.nested[4]).toBeInstanceOf(Date);
    expect(decoded.map.get("a")).toBe(1n);
    expect(decoded.set.has("two")).toBe(true);
    expect(decoded.__cheeseType).toBe("not-a-tag");
    expect(decoded["weird key"]).toEqual({ value: true });
    expect(encodeCaptureData({ self: null })).toEqual({ self: null });
    expect(() => decodeCaptureData({ __cheeseType: "mystery" })).toThrow(CaptureFileError);
  });
});

describe("Cheese capture container", () => {
  test("round-trips all packet fields, session metadata, metadata-only rows and typed data", async () => {
    const binary = makePacket("1.20.4", "play", "keep_alive", { keepAliveId: 77n });
    const packets: CaptureArchivePacket[] = [
      testPacket({
        name: "keep_alive",
        raw: binary.raw,
        length: binary.raw.length,
        data: binary.data,
        timestamp: 1_700_000_000_100,
      }),
      testPacket({
        state: "play",
        name: "metadata_only_packet",
        metadataOnly: true,
        length: 9,
        timestamp: 1_700_000_000_200,
      }),
      testPacket({
        direction: "outgoing",
        state: "login",
        name: "login_start",
        validity: "invalid",
        diagnostic: "trailing bytes",
        raw: Buffer.from([0x00, 0xaa, 0xbb]),
        data: { preserved: 1n, bytes: Buffer.from([1, 2, 3]) },
        timestamp: 1_700_000_001_000,
      }),
      testPacket({
        name: "custom_payload|test:channel",
        channel: "test:channel",
        codec: { id: "custom:test", label: "Test", source: "custom", status: "ok" },
        raw: Buffer.from([0x0b, 0x01, 0x02]),
        data: { channel: "test:channel", data: Buffer.from([1, 2]) },
        timestamp: 1_700_000_001_100,
      }),
    ];
    const session: CaptureFileSession = {
      version: "1.20.4",
      targetHost: "play.example.com",
      targetPort: 25565,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_000_900,
    };
    const buffer = await buildCaptureFile({
      packets,
      session,
      exportedAt: "2026-12-25T00:00:00.000Z",
    });
    expect(buffer.subarray(0, 8).toString("ascii")).toBe("CHSCAP01");
    const parsed = await parseCaptureFile(buffer);
    expect(parsed.complete).toBe(true);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.exportedAt).toBe("2026-12-25T00:00:00.000Z");
    expect(parsed.session).toEqual(session);
    expect(parsed.packets).toHaveLength(4);

    const first = parsed.packets[0]!;
    expect(first.raw.equals(binary.raw)).toBe(true);
    expect(first.data).toEqual(binary.data);
    expect(first.name).toBe("keep_alive");

    const metadataOnly = parsed.packets[1]!;
    expect(metadataOnly.metadataOnly).toBe(true);
    expect(metadataOnly.length).toBe(9);
    expect(metadataOnly.raw.length).toBe(0);
    expect(metadataOnly.data).toBeNull();

    const invalid = parsed.packets[2]!;
    expect(invalid.validity).toBe("invalid");
    expect(invalid.diagnostic).toBe("trailing bytes");
    expect(invalid.direction).toBe("outgoing");
    expect(invalid.state).toBe("login");
    expect((invalid.data as { preserved: bigint }).preserved).toBe(1n);
    expect(Buffer.isBuffer((invalid.data as { bytes: Buffer }).bytes)).toBe(true);

    const custom = parsed.packets[3]!;
    expect(custom.channel).toBe("test:channel");
    expect(custom.codec).toEqual({
      id: "custom:test",
      label: "Test",
      source: "custom",
      status: "ok",
    });
  });

  test("recovers complete chunks from truncated or corrupt archives and rejects non-capture files", async () => {
    const packets: CaptureArchivePacket[] = [];
    for (let index = 0; index < 130; index += 1) {
      packets.push(
        testPacket({
          name: "chunked",
          raw: Buffer.alloc(16, index % 256),
          data: { index },
          timestamp: 1_700_000_000_000 + index,
        }),
      );
    }
    const buffer = await buildCaptureFile({
      packets,
      session: {
        version: "1.20.4",
        targetHost: "host",
        targetPort: 25565,
        startedAt: 1_700_000_000_000,
      },
      exportedAt: "2026-12-25T00:00:00.000Z",
    });

    // Find where the second chunk starts after the header and first chunk.
    const headerLength = buffer.readUInt32BE(12);
    const firstChunkOffset = 16 + headerLength;
    const firstChunkCompressed = buffer.readUInt32BE(firstChunkOffset + 4);
    const secondChunkOffset = firstChunkOffset + 16 + firstChunkCompressed;

    const truncated = buffer.subarray(0, secondChunkOffset + 12);
    const recovered = await parseCaptureFile(truncated);
    expect(recovered.complete).toBe(false);
    expect(recovered.packets).toHaveLength(128);
    expect(recovered.packets[0]?.name).toBe("chunked");
    expect(recovered.warnings.length).toBeGreaterThan(0);

    const corrupt = Buffer.from(buffer);
    // Flip one checksum byte so decompression succeeds but integrity fails.
    corrupt[secondChunkOffset + 12] = (corrupt[secondChunkOffset + 12] ?? 0) ^ 0xff;
    const corruptParsed = await parseCaptureFile(corrupt);
    expect(corruptParsed.complete).toBe(false);
    expect(corruptParsed.packets).toHaveLength(128);
    expect(corruptParsed.warnings.some((warning) => warning.includes("integrity"))).toBe(true);

    // Missing trailer still recovers all chunks, flagged incomplete.
    const noTrailer = buffer.subarray(0, buffer.length - 20);
    const untrailered = await parseCaptureFile(noTrailer);
    expect(untrailered.complete).toBe(false);
    expect(untrailered.packets).toHaveLength(130);
    expect(untrailered.warnings.some((warning) => warning.includes("missing trailer"))).toBe(true);

    await expect(parseCaptureFile(Buffer.from("not a capture"))).rejects.toThrow(CaptureFileError);
    await expect(parseCaptureFile(Buffer.alloc(0))).rejects.toThrow(CaptureFileError);
  });
});

describe("ReplayMod .mcpr export and import", () => {
  test("round-trips login/configuration/play packets with metadata and omissions", async () => {
    const version = "1.20.4";
    const login = makePacket(version, "login", "success", {
      uuid: "00000000-0000-0000-0000-000000000001",
      username: "Steve",
      properties: [],
    });
    const configFinish = makePacket(version, "configuration", "finish_configuration", {});
    const configOutgoing = makePacket(
      version,
      "configuration",
      "finish_configuration",
      {},
      "outgoing",
    );
    const keepAlive = makePacket(version, "play", "keep_alive", { keepAliveId: 4242n });

    const packets: CaptureArchivePacket[] = [
      testPacket({
        state: "login",
        name: "encryption_begin",
        raw: Buffer.from([0x01]),
        data: {},
        timestamp: 1_000,
      }),
      testPacket({
        state: "login",
        name: "success",
        packetId: 0x02,
        raw: login.raw,
        length: login.raw.length,
        data: login.data,
        timestamp: 1_100,
      }),
      testPacket({
        state: "configuration",
        name: "finish_configuration",
        packetId: 0x02,
        raw: configFinish.raw,
        length: configFinish.raw.length,
        data: configFinish.data,
        timestamp: 1_200,
      }),
      testPacket({
        state: "configuration",
        direction: "outgoing",
        name: "finish_configuration",
        packetId: 0x02,
        raw: configOutgoing.raw,
        length: configOutgoing.raw.length,
        data: configOutgoing.data,
        timestamp: 1_250,
      }),
      testPacket({
        state: "play",
        name: "keep_alive",
        raw: keepAlive.raw,
        length: keepAlive.raw.length,
        data: keepAlive.data,
        timestamp: 1_900,
      }),
      testPacket({
        state: "play",
        name: "keep_alive",
        metadataOnly: true,
        length: 9,
        timestamp: 2_000,
      }),
      testPacket({
        state: "status",
        name: "response",
        raw: Buffer.from([0x00]),
        data: {},
        timestamp: 2_100,
      }),
    ];
    const session: CaptureFileSession = {
      version,
      targetHost: "mc.example.org",
      targetPort: 25565,
      startedAt: 1_000,
    };
    const built = await buildMcprReplay({ packets, session, now: 3_000 });
    expect(built.packetCount).toBe(3);
    expect(built.omittedPackets).toBe(4);
    expect(built.omissions).toEqual({
      outgoing: 1,
      metadataOnly: 1,
      otherState: 1,
      loginHandshake: 1,
    });
    expect(built.protocol).toBe(765);
    expect(built.durationMs).toBe(900);
    expect(built.serverName).toBe("mc.example.org:25565");

    const entries = await readZip(built.buffer);
    expect([...entries.keys()].sort()).toEqual(["metaData.json", "recording.tmcpr"]);
    const metadata = JSON.parse(entries.get("metaData.json")!.toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(metadata).toMatchObject({
      singleplayer: false,
      serverName: "mc.example.org:25565",
      duration: 900,
      date: 1000,
      mcversion: version,
      fileFormat: "MCPR",
      fileFormatVersion: 14,
      protocol: 765,
      generator: "Cheese 0.1.0",
      selfId: -1,
      players: [],
    });

    const recording = entries.get("recording.tmcpr")!;
    let cursor = 0;
    const times: number[] = [];
    while (cursor < recording.length) {
      const time = recording.readInt32BE(cursor);
      const length = recording.readInt32BE(cursor + 4);
      times.push(time);
      expect(length).toBeGreaterThan(0);
      cursor += 8 + length;
    }
    expect(cursor).toBe(recording.length);
    expect(times).toEqual([100, 200, 900]);

    const parsed = await parseMcprReplay(built.buffer);
    expect(parsed.version).toBe(version);
    expect(parsed.protocol).toBe(765);
    expect(parsed.date).toBe(1000);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.packets).toHaveLength(3);
    expect(parsed.packets.map((packet) => [packet.state, packet.direction, packet.name])).toEqual([
      ["login", "incoming", "success"],
      ["configuration", "incoming", "finish_configuration"],
      ["play", "incoming", "keep_alive"],
    ]);
    expect(parsed.packets[0]?.timestamp).toBe(1100);
    expect(parsed.packets[2]?.timestamp).toBe(1900);
    expect(parsed.packets[0]?.raw.equals(login.raw)).toBe(true);
    expect(parsed.packets[1]?.raw.equals(configFinish.raw)).toBe(true);
    expect(parsed.packets[2]?.data).toEqual(keepAlive.data);
  });

  test("synthesizes login/configuration handshake packets for play-only captures", async () => {
    const keepAlive = makePacket("1.20.4", "play", "keep_alive", { keepAliveId: 77n });
    const built = await buildMcprReplay({
      packets: [
        testPacket({
          state: "play",
          name: "keep_alive",
          raw: keepAlive.raw,
          length: keepAlive.raw.length,
          data: keepAlive.data,
          timestamp: 5_000,
        }),
      ],
      session: {
        version: "1.20.4",
        targetHost: "host",
        targetPort: 25565,
        startedAt: 5_000,
      },
    });
    expect(built.syntheticPackets).toBe(2);
    expect(built.packetCount).toBe(3);
    const parsed = await parseMcprReplay(built.buffer);
    expect(parsed.packets.map((packet) => [packet.state, packet.name])).toEqual([
      ["login", "success"],
      ["configuration", "finish_configuration"],
      ["play", "keep_alive"],
    ]);
    expect(parsed.warnings).toEqual([]);

    // Versions without a configuration state only need the synthetic login success.
    const oldKeepAlive = makePacket("1.16.5", "play", "keep_alive", { keepAliveId: 88n });
    const oldBuilt = await buildMcprReplay({
      packets: [
        testPacket({
          version: "1.16.5",
          state: "play",
          name: "keep_alive",
          raw: oldKeepAlive.raw,
          length: oldKeepAlive.raw.length,
          data: oldKeepAlive.data,
          timestamp: 5_000,
        }),
      ],
      session: {
        version: "1.16.5",
        targetHost: "host",
        targetPort: 25565,
        startedAt: 5_000,
      },
    });
    expect(oldBuilt.syntheticPackets).toBe(1);
    const oldParsed = await parseMcprReplay(oldBuilt.buffer);
    expect(oldParsed.packets.map((packet) => [packet.state, packet.name])).toEqual([
      ["login", "success"],
      ["play", "keep_alive"],
    ]);
  });

  test("reports empty and mixed-version captures clearly", async () => {
    const session: CaptureFileSession = {
      version: "1.20.4",
      targetHost: "host",
      targetPort: 25565,
      startedAt: 1,
    };
    await expect(
      buildMcprReplay({
        packets: [testPacket({ direction: "outgoing", raw: Buffer.from([0x00]) })],
        session,
      }),
    ).rejects.toThrow("no clientbound login, configuration, or play packets");
    await expect(
      buildMcprReplay({
        packets: [
          testPacket({ version: "1.20.4", raw: Buffer.from([0x00, 0x01]) }),
          testPacket({ version: "1.21.4", raw: Buffer.from([0x00, 0x01]) }),
        ],
        session,
      }),
    ).rejects.toThrow("mixes Java versions");
  });

  test("reads truncated ReplayMod recordings by recovering complete packets", async () => {
    const keepAlive = makePacket("1.20.4", "play", "keep_alive", { keepAliveId: 5n });
    const built = await buildMcprReplay({
      packets: [
        testPacket({
          state: "play",
          name: "keep_alive",
          raw: keepAlive.raw,
          length: keepAlive.raw.length,
          data: keepAlive.data,
          timestamp: 1_000_500,
        }),
      ],
      session: {
        version: "1.20.4",
        targetHost: "host",
        targetPort: 25565,
        startedAt: 1_000_000,
      },
    });
    // Rebuild a zip with a truncated recording (valid ZIP, partial tmcpr stream).
    const entries = await readZip(built.buffer);
    const recording = entries.get("recording.tmcpr")!;
    const truncatedZip = await writeZip([
      {
        name: "recording.tmcpr",
        data: recording.subarray(0, recording.length - 2),
        compress: false,
      },
      { name: "metaData.json", data: entries.get("metaData.json")!, compress: false },
    ]);
    const parsed = await parseMcprReplay(truncatedZip);
    expect(parsed.packets).toHaveLength(2);
    expect(parsed.packets.map((packet) => packet.name)).toEqual([
      "success",
      "finish_configuration",
    ]);
    expect(parsed.warnings.some((warning) => warning.includes("incomplete packet"))).toBe(true);
    await expect(parseMcprReplay(Buffer.from("not a zip"))).rejects.toThrow(
      "Invalid ReplayMod replay",
    );
  });

  test("bounds decompression when a ZIP entry declares a zero uncompressed size", async () => {
    const zip = await writeZip([{ name: "bomb.bin", data: Buffer.alloc(64 * 1024, 0x41) }]);
    const mutated = Buffer.from(zip);
    mutated.writeUInt32LE(0, 22);
    const centralSignature = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    const central = mutated.indexOf(centralSignature);
    expect(central).toBeGreaterThan(0);
    mutated.writeUInt32LE(0, central + 24);
    await expect(readZip(mutated)).rejects.toThrow(/could not be decompressed|uncompressed size/);
  });

  test("rejects ZIP entries with a CRC mismatch or encryption flag", async () => {
    const stored = await writeZip([
      { name: "payload.txt", data: Buffer.from("hello world"), compress: false },
    ]);
    const corrupted = Buffer.from(stored);
    const dataOffset = corrupted.indexOf(Buffer.from("hello world"));
    expect(dataOffset).toBeGreaterThan(0);
    corrupted[dataOffset] = (corrupted[dataOffset] ?? 0) ^ 0xff;
    await expect(readZip(corrupted)).rejects.toThrow(/CRC check/);

    const encrypted = Buffer.from(stored);
    encrypted.writeUInt16LE(1, 6);
    const centralSignature = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    const central = encrypted.indexOf(centralSignature);
    expect(central).toBeGreaterThan(0);
    encrypted.writeUInt16LE(1, central + 8);
    await expect(readZip(encrypted)).rejects.toThrow(/encrypted/);
  });
});

describe("AppService capture export/import", () => {
  async function makeNativeArchive(path: string): Promise<{
    session: CaptureFileSession;
    packetCount: number;
  }> {
    const version = "1.20.4";
    const login = makePacket(version, "login", "success", {
      uuid: "00000000-0000-0000-0000-000000000001",
      username: "Steve",
      properties: [],
    });
    const configFinish = makePacket(version, "configuration", "finish_configuration", {});
    const keepAlive = makePacket(version, "play", "keep_alive", { keepAliveId: 987654321n });
    const packets: CaptureArchivePacket[] = [
      testPacket({
        state: "login",
        name: "encryption_begin",
        packetId: 0x01,
        raw: Buffer.from([0x01]),
        data: {},
        timestamp: 1_700_000_000_100,
      }),
      testPacket({
        state: "login",
        name: "success",
        packetId: 0x02,
        raw: login.raw,
        length: login.raw.length,
        data: login.data,
        timestamp: 1_700_000_000_200,
      }),
      testPacket({
        state: "configuration",
        name: "finish_configuration",
        packetId: 0x02,
        raw: configFinish.raw,
        length: configFinish.raw.length,
        data: configFinish.data,
        timestamp: 1_700_000_000_300,
      }),
      testPacket({
        state: "play",
        direction: "outgoing",
        name: "keep_alive",
        packetId: 0x18,
        raw: makePacket(version, "play", "keep_alive", { keepAliveId: 111n }, "outgoing").raw,
        data: { keepAliveId: 111n },
        timestamp: 1_700_000_000_400,
      }),
      testPacket({
        state: "play",
        name: "keep_alive",
        packetId: 0x24,
        raw: keepAlive.raw,
        length: keepAlive.raw.length,
        data: keepAlive.data,
        timestamp: 1_700_000_000_500,
      }),
      testPacket({
        state: "play",
        name: "keep_alive",
        packetId: 0x24,
        metadataOnly: true,
        length: 12,
        timestamp: 1_700_000_000_600,
      }),
      testPacket({
        state: "status",
        name: "broken",
        raw: Buffer.from([0xfe, 0x01]),
        data: { invalid: true },
        validity: "invalid",
        diagnostic: "Unable to decode",
        timestamp: 1_700_000_000_800,
      }),
    ];
    const session: CaptureFileSession = {
      version,
      targetHost: "mc.example.org",
      targetPort: 25565,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_000_900,
    };
    writeFileSync(
      path,
      await buildCaptureFile({
        packets,
        session,
        exportedAt: "2026-12-25T00:00:00.000Z",
      }),
    );
    return { session, packetCount: packets.length };
  }

  test("imports a capture, exports both formats, and appends an imported ReplayMod replay", async () => {
    const outbound: OutboundMessage[] = [];
    const { root, service, downloadsDir } = setupApp(
      "capture-app",
      () => 1_700_000_000_000,
      outbound,
    );
    const sourcePath = join(root, "source.cheese");
    const { session: sourceSession, packetCount } = await makeNativeArchive(sourcePath);

    const imported = await service.importCapture({ path: sourcePath, mode: "replace" });
    // Import returns a full snapshot and must not race the renderer with clear/add events.
    expect(
      outbound.filter(
        (message) => message.type === "packetsAdded" || message.type === "packetsRemoved",
      ),
    ).toEqual([]);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.data).toMatchObject({
      format: "cheese",
      mode: "replace",
      importedPackets: packetCount,
      replacedPackets: 0,
      scope: "full",
      warnings: [],
      captureGeneration: 0,
    });
    expect(imported.data.packets).toHaveLength(packetCount);
    expect(imported.data.packets.map((packet) => packet.id)).toEqual(
      Array.from({ length: packetCount }, (_, index) => index + 1),
    );
    const metadataOnly = imported.data.packets.find((packet) => packet.metadataOnly);
    expect(metadataOnly?.length).toBe(12);
    const metadataDetail = service.getPacketDetail(metadataOnly?.id);
    expect(metadataDetail.ok).toBe(true);
    if (metadataDetail.ok) {
      expect(metadataDetail.data.detail?.preview.json).toBe("");
    }
    const invalid = imported.data.packets.find((packet) => packet.validity === "invalid");
    expect(invalid?.diagnostic).toBe("Unable to decode");

    // Re-importing as append keeps existing packets and assigns fresh packet ids.
    const appended = await service.importCapture({ path: sourcePath, mode: "append" });
    expect(appended.ok).toBe(true);
    if (!appended.ok) return;
    expect(appended.data.replacedPackets).toBe(0);
    expect(appended.data.packets).toHaveLength(packetCount * 2);
    expect(appended.data.captureGeneration).toBe(0);

    // Replace clears the capture and resets counters before loading the file again.
    const replaced = await service.importCapture({ path: sourcePath, mode: "replace" });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.data.replacedPackets).toBe(packetCount * 2);
    expect(replaced.data.packets).toHaveLength(packetCount);
    expect(replaced.data.captureGeneration).toBe(1);

    // Full capture export preserves session metadata, metadata-only lengths and invalid flags.
    const exported = await service.exportCapture({ format: "cheese" });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.data.format).toBe("cheese");
    expect(exported.data.filename.endsWith(".cheese")).toBe(true);
    expect(exported.data.path.startsWith(join(downloadsDir, "Cheese"))).toBe(true);
    expect(exported.data.packetCount).toBe(packetCount);
    expect(exported.data.metadataOnlyCount).toBe(1);
    const exportedArchive = await parseCaptureFile(readFileSync(exported.data.path));
    expect(exportedArchive.complete).toBe(true);
    expect(exportedArchive.packets).toHaveLength(packetCount);
    expect(exportedArchive.session).toEqual(sourceSession);
    const exportedMetadataOnly = exportedArchive.packets.find((packet) => packet.metadataOnly);
    expect(exportedMetadataOnly?.length).toBe(12);
    expect(exportedMetadataOnly?.raw.length).toBe(0);
    const exportedKeepAlive = exportedArchive.packets.find(
      (packet) =>
        packet.version === "1.20.4" &&
        packet.name === "keep_alive" &&
        !packet.metadataOnly &&
        packet.direction === "incoming",
    );
    const keepAliveData = exportedKeepAlive?.data as { keepAliveId: ArrayLike<number> } | undefined;
    expect(Array.from(keepAliveData?.keepAliveId ?? [])).toEqual([0, 987654321]);
    const exportedInvalid = exportedArchive.packets.find((packet) => packet.validity === "invalid");
    expect(exportedInvalid?.diagnostic).toBe("Unable to decode");

    // ReplayMod export omits outgoing/status/metadata-only packets and imports back.
    const replay = await service.exportCapture({ format: "mcpr" });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.data).toMatchObject({
      format: "mcpr",
      version: "1.20.4",
      protocol: 765,
      packetCount: 3,
      omittedPackets: 4,
      durationMs: 500,
      omissions: { outgoing: 1, metadataOnly: 1, otherState: 1, loginHandshake: 1 },
    });
    expect(replay.data.filename.endsWith(".mcpr")).toBe(true);
    const parsedReplay = await parseMcprReplay(readFileSync(replay.data.path));
    expect(parsedReplay.metadata.serverName).toBe("mc.example.org:25565");
    expect(parsedReplay.warnings).toEqual([]);
    expect(parsedReplay.packets.map((packet) => [packet.state, packet.name])).toEqual([
      ["login", "success"],
      ["configuration", "finish_configuration"],
      ["play", "keep_alive"],
    ]);

    // Clear then append the MCPR import as clientbound-only packets.
    expect(service.clearPackets().ok).toBe(true);
    const mcprImport = await service.importCapture({ path: replay.data.path, mode: "append" });
    expect(mcprImport.ok).toBe(true);
    if (!mcprImport.ok) return;
    expect(mcprImport.data).toMatchObject({
      format: "mcpr",
      mode: "append",
      importedPackets: 3,
      replacedPackets: 0,
      scope: "clientbound",
      sourceVersion: "1.20.4",
      warnings: [],
    });
    expect(mcprImport.data.packets.map((packet) => packet.direction)).toEqual([
      "incoming",
      "incoming",
      "incoming",
    ]);
    expect(mcprImport.data.packets.map((packet) => packet.state)).toEqual([
      "login",
      "configuration",
      "play",
    ]);

    await service.dispose();
  });

  test("writes packet saves, capture/replay exports, and text exports to chosen folders", async () => {
    const { root, service, downloadsDir } = setupApp("export-locations", () => 1_700_000_000_000);
    const sourcePath = join(root, "source.cheese");
    await makeNativeArchive(sourcePath);
    const imported = await service.importCapture({ path: sourcePath, mode: "replace" });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    const packet = imported.data.packets.find(
      (candidate) => !candidate.metadataOnly && candidate.validity !== "invalid",
    );
    expect(packet).toBeDefined();
    if (!packet) return;

    const chosen = join(root, "chosen-folder");
    const saved = await service.savePacket(packet.id, chosen);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.directory).toBe(chosen);
    expect(saved.data.path).toBe(join(chosen, saved.data.filename));
    expect(existsSync(saved.data.path)).toBe(true);
    expect(JSON.parse(readFileSync(saved.data.path, "utf8")).format).toBe("cheese-packet@1");
    const savedAgain = await service.savePacket(packet.id, chosen);
    expect(savedAgain.ok).toBe(true);
    if (savedAgain.ok) {
      expect(savedAgain.data.directory).toBe(chosen);
      expect(savedAgain.data.filename).toContain("-2.json");
    }
    const defaultSave = await service.savePacket(packet.id);
    expect(defaultSave.ok).toBe(true);
    if (defaultSave.ok) {
      expect(defaultSave.data.directory).toBe(join(downloadsDir, "Cheese"));
      expect(defaultSave.data.path).toBe(join(downloadsDir, "Cheese", defaultSave.data.filename));
    }
    const invalidSave = await service.savePacket(packet.id, "relative/folder");
    expect(invalidSave.ok).toBe(false);
    if (!invalidSave.ok) expect(invalidSave.error.code).toBe("invalid_export_location");

    const blocked = join(root, "not-a-folder");
    writeFileSync(blocked, "occupied");
    const blockedSave = await service.savePacket(packet.id, blocked);
    expect(blockedSave.ok).toBe(false);
    if (!blockedSave.ok) {
      expect(blockedSave.error.code).toBe("save_failed");
      expect(blockedSave.error.message).toContain(blocked);
    }

    const jsonDir = join(root, "json-exports");
    const textExport = await service.writeExportFile({
      baseName: "filters-test",
      extension: "json",
      content: '{"format":"cheese-filters@1","filters":[]}\n',
      directory: jsonDir,
    });
    expect(textExport.ok).toBe(true);
    if (!textExport.ok) return;
    expect(textExport.data).toMatchObject({
      directory: jsonDir,
      filename: "filters-test.json",
      path: join(jsonDir, "filters-test.json"),
    });
    expect(readFileSync(textExport.data.path, "utf8")).toBe(
      '{"format":"cheese-filters@1","filters":[]}\n',
    );
    expect(textExport.data.sizeBytes).toBe(
      Buffer.byteLength('{"format":"cheese-filters@1","filters":[]}\n', "utf8"),
    );
    const textAgain = await service.writeExportFile({
      baseName: "filters-test",
      extension: "json",
      content: '{"second":true}\n',
      directory: jsonDir,
    });
    expect(textAgain.ok).toBe(true);
    if (textAgain.ok) {
      expect(textAgain.data.filename).toBe("filters-test-2.json");
      expect(textAgain.data.directory).toBe(jsonDir);
      expect(readFileSync(join(jsonDir, "filters-test.json"), "utf8")).toBe(
        '{"format":"cheese-filters@1","filters":[]}\n',
      );
      expect(readFileSync(textAgain.data.path, "utf8")).toBe('{"second":true}\n');
    }
    const defaultReport = await service.writeExportFile({
      baseName: "report",
      extension: "md",
      content: "# Report\n",
    });
    expect(defaultReport.ok).toBe(true);
    if (defaultReport.ok) {
      expect(defaultReport.data.directory).toBe(join(downloadsDir, "Cheese"));
      expect(defaultReport.data.path).toBe(join(downloadsDir, "Cheese", "report.md"));
      expect(existsSync(defaultReport.data.path)).toBe(true);
    }
    const badTextName = await service.writeExportFile({
      baseName: "../escape",
      extension: "json",
      content: "{}",
    });
    expect(badTextName.ok).toBe(false);
    if (!badTextName.ok) expect(badTextName.error.code).toBe("invalid_export");
    const badTextLocation = await service.writeExportFile({
      baseName: "ok",
      extension: "json",
      content: "{}",
      directory: "relative",
    });
    expect(badTextLocation.ok).toBe(false);
    if (!badTextLocation.ok) expect(badTextLocation.error.code).toBe("invalid_export");
    const blockedText = await service.writeExportFile({
      baseName: "ok",
      extension: "json",
      content: "{}",
      directory: blocked,
    });
    expect(blockedText.ok).toBe(false);
    if (!blockedText.ok) {
      expect(blockedText.error.code).toBe("export_failed");
      expect(blockedText.error.message).toContain(blocked);
    }

    const captureDir = join(root, "capture-exports");
    const cheese = await service.exportCapture({ format: "cheese", directory: captureDir });
    expect(cheese.ok).toBe(true);
    if (!cheese.ok) return;
    expect(cheese.data.directory).toBe(captureDir);
    expect(cheese.data.path).toBe(join(captureDir, cheese.data.filename));
    expect(cheese.data.filename.endsWith(".cheese")).toBe(true);
    expect(existsSync(cheese.data.path)).toBe(true);
    expect((await parseCaptureFile(readFileSync(cheese.data.path))).complete).toBe(true);
    const cheeseAgain = await service.exportCapture({ format: "cheese", directory: captureDir });
    expect(cheeseAgain.ok).toBe(true);
    if (cheeseAgain.ok) {
      expect(cheeseAgain.data.directory).toBe(captureDir);
      expect(cheeseAgain.data.filename).toContain("-2.cheese");
    }

    const replayDir = join(root, "replay-exports");
    const replay = await service.exportCapture({
      format: "mcpr",
      directory: replayDir,
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.data.directory).toBe(replayDir);
      expect(replay.data.path).toBe(join(replayDir, replay.data.filename));
      expect(replay.data.filename.endsWith(".mcpr")).toBe(true);
      expect(existsSync(replay.data.path)).toBe(true);
    }
    const badLocation = await service.exportCapture({ format: "cheese", directory: "relative" });
    expect(badLocation.ok).toBe(false);
    if (!badLocation.ok) expect(badLocation.error.code).toBe("invalid_export");
    const blockedCapture = await service.exportCapture({ format: "cheese", directory: blocked });
    expect(blockedCapture.ok).toBe(false);
    if (!blockedCapture.ok) {
      expect(blockedCapture.error.code).toBe("export_failed");
      expect(blockedCapture.error.message).toContain(blocked);
    }

    await service.dispose();
  });

  test("returns readable errors for invalid requests, unsupported files and missing paths", async () => {
    const { root, service } = setupApp("capture-errors");

    const noPackets = await service.exportCapture({ format: "cheese" });
    expect(noPackets.ok).toBe(false);
    if (!noPackets.ok) expect(noPackets.error.code).toBe("no_packets");

    const noReplay = await service.exportCapture({ format: "mcpr" });
    expect(noReplay.ok).toBe(false);
    if (!noReplay.ok) expect(noReplay.error.code).toBe("no_packets");

    const unknownFile = join(root, "unknown.bin");
    writeFileSync(unknownFile, "not a capture");
    const unknown = await service.importCapture({ path: unknownFile, mode: "replace" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe("invalid_capture_file");

    const missing = await service.importCapture({
      path: join(root, "does-not-exist.cheese"),
      mode: "replace",
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("capture_read_failed");

    const badInput = await service.importCapture({ path: 5, mode: "replace" });
    expect(badInput.ok).toBe(false);
    if (!badInput.ok) expect(badInput.error.code).toBe("invalid_import");

    // A native archive whose version is not in the catalog is rejected cleanly.
    const unsupportedSource = join(root, "future.cheese");
    writeFileSync(
      unsupportedSource,
      await buildCaptureFile({
        packets: [
          testPacket({
            version: "99.99.9",
            raw: Buffer.from([0x00]),
            data: {},
          }),
        ],
        session: {
          version: "99.99.9",
          targetHost: "future",
          targetPort: 25565,
          startedAt: 1,
        },
        exportedAt: "2026-12-25T00:00:00.000Z",
      }),
    );
    const unsupported = await service.importCapture({ path: unsupportedSource, mode: "replace" });
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) expect(unsupported.error.code).toBe("unsupported_version");

    await service.dispose();
  });

  test("exports and re-imports captures larger than 10,000 packets", async () => {
    const packets = Array.from({ length: 10_001 }, (_, index) =>
      testPacket({
        timestamp: 1_700_000_000_000 + index,
        raw: Buffer.from([0x00]),
        data: {},
      }),
    );
    const built = await buildCaptureFile({
      packets,
      session: {
        version: "1.20.4",
        targetHost: "play.example.com",
        targetPort: 25565,
        startedAt: 1_700_000_000_000,
      },
      exportedAt: "2026-12-25T00:00:00.000Z",
    });
    const parsed = await parseCaptureFile(built);
    expect(parsed.complete).toBe(true);
    expect(parsed.packets).toHaveLength(10_001);
    expect(parsed.warnings).toEqual([]);
  });

  test("exports a live loopback session with target metadata and imports the replay back", async () => {
    const { service, downloadsDir } = setupApp("capture-live", () => Date.now());
    expect(service.addOfflineAccount("Tester").ok).toBe(true);

    const { client, serverClient, backendPort } = await startBackendProxy({
      service,
      openBackends,
    });
    const remote = serverClient as unknown as { write(name: string, data: unknown): void };
    remote.write("keep_alive", { keepAliveId: 2468n });

    await waitUntil(
      () =>
        service
          .getBootstrap()
          .packets.some(
            (packet) => packet.name === "keep_alive" && packet.direction === "incoming",
          ),
      6000,
      "live keep_alive capture",
    );
    const livePackets = service.getBootstrap().packets;
    expect(
      livePackets.some((packet) => packet.name === "success" && packet.state === "login"),
    ).toBe(true);
    expect(
      livePackets.some(
        (packet) => packet.name === "finish_configuration" && packet.direction === "incoming",
      ),
    ).toBe(true);
    const replay = await service.exportCapture({ format: "mcpr" });
    if (!replay.ok)
      throw new Error(
        `${replay.error.code}: ${replay.error.message} | ${replay.error.context ?? ""}`,
      );
    expect(replay.ok).toBe(true);
    expect(replay.data.path.startsWith(join(downloadsDir, "Cheese"))).toBe(true);
    expect(replay.data.omittedPackets).toBeGreaterThanOrEqual(1); // outgoing login_start at minimum
    const parsedReplay = await parseMcprReplay(readFileSync(replay.data.path));
    expect(parsedReplay.metadata.serverName).toBe(`127.0.0.1:${backendPort}`);
    expect(parsedReplay.metadata.mcversion).toBe("1.20.4");
    expect(parsedReplay.metadata.protocol).toBe(765);
    expect(parsedReplay.warnings).toEqual([]);
    expect(parsedReplay.packets.every((packet) => packet.direction === "incoming")).toBe(true);
    expect(
      parsedReplay.packets.some(
        (packet) => packet.state === "play" && packet.name === "keep_alive",
      ),
    ).toBe(true);
    expect(
      parsedReplay.packets.some((packet) => packet.state === "login" && packet.name === "success"),
    ).toBe(true);
    const keepAlive = parsedReplay.packets.find(
      (packet) => packet.name === "keep_alive" && packet.state === "play",
    );
    const keepAliveData = keepAlive?.data as { keepAliveId: ArrayLike<number> } | undefined;
    expect(Array.from(keepAliveData?.keepAliveId ?? [])).toEqual([0, 2468]);

    const archive = await service.exportCapture({ format: "cheese" });
    expect(archive.ok).toBe(true);
    if (!archive.ok) return;
    const parsedArchive = await parseCaptureFile(readFileSync(archive.data.path));
    expect(parsedArchive.complete).toBe(true);
    expect(parsedArchive.packets.some((packet) => packet.direction === "outgoing")).toBe(true);
    expect(parsedArchive.session).toMatchObject({
      targetHost: "127.0.0.1",
      targetPort: backendPort,
      version: "1.20.4",
    });
    expect(parsedArchive.session.startedAt).toBeGreaterThan(0);

    // Clear and import the ReplayMod file into the workbench.
    expect(service.clearPackets().ok).toBe(true);
    const imported = await service.importCapture({ path: replay.data.path, mode: "append" });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.data.importedPackets).toBe(parsedReplay.packets.length);
    expect(imported.data.scope).toBe("clientbound");
    expect(imported.data.sourceVersion).toBe("1.20.4");

    client.end();
    await service.stopListening();
    await service.dispose();
  });
});
