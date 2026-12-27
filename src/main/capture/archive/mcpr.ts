import {
  CAPTURE_GENERATOR,
  type CaptureExportOmissions,
  countMcprOmissions,
  isMcprRecordablePacket,
  MAX_CAPTURE_IMPORT_FILE_BYTES,
  MAX_CAPTURE_IMPORT_PACKETS,
  MAX_CAPTURE_IMPORT_RAW_BYTES,
  MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES,
  MCPR_FILE_FORMAT_VERSION,
} from "@shared/contracts/captureFiles";
import type { ProtocolState } from "@shared/contracts/models";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { getProtocolVersion, loadVersionData, protocol } from "@/main/protocol/catalog";
import type { CaptureArchivePacket, CaptureFileSession } from "./captureFile";
import { CaptureFileError } from "./captureFile";
import { IncomingDecoder } from "./mcprDecoder";
import { MAX_INT32, type McprMetadata, parseMcprMetadata } from "./mcprMetadata";
import { readZip, writeZip } from "./zip";

export type { McprMetadata } from "./mcprMetadata";

const MCPR_RECORDING_ENTRY = "recording.tmcpr";
const MCPR_METADATA_ENTRY = "metaData.json";

export interface BuildMcprInput {
  /** Packets for one session; non-recordable packets are counted and skipped. */
  packets: readonly CaptureArchivePacket[];
  session: CaptureFileSession;
  /** Timestamp used for ZIP headers and metadata fallback. */
  now?: number;
}

export interface BuiltMcprReplay {
  buffer: Buffer;
  version: string;
  protocol: number;
  packetCount: number;
  omittedPackets: number;
  omissions: CaptureExportOmissions;
  /** Synthetic LoginSuccess / FinishConfiguration packets prepended for play-only captures. */
  syntheticPackets: number;
  durationMs: number;
  date: number;
  serverName: string;
}

export interface ParsedMcprReplay {
  metadata: McprMetadata;
  version: string;
  protocol: number;
  date: number;
  serverName: string;
  /** Parsed clientbound packets; `sessionId` is a placeholder (0) until imported. */
  packets: CaptureArchivePacket[];
  warnings: string[];
}

function formatServerName(targetHost: string, targetPort: number): string {
  const host = targetHost.trim() || "Cheese capture";
  if (targetPort <= 0) return host;
  if (host.includes(":") && !host.startsWith("[")) return `[${host}]:${targetPort}`;
  return `${host}:${targetPort}`;
}

function synthesizeClientboundPacket(
  version: string,
  state: "login" | "configuration",
  name: string,
  params: Record<string, unknown>,
): Buffer {
  const codecVersion = loadVersionData(version).version.minecraftVersion ?? version;
  const serializer = protocol.createSerializer({
    isServer: true,
    version: codecVersion,
    state: state === "login" ? protocol.states.LOGIN : protocol.states.CONFIGURATION,
    customPackets: undefined,
  });
  return Buffer.from(serializer.createPacketBuffer({ name, params }));
}

function syntheticLoginPackets(
  version: string,
  firstState: ProtocolState,
  hasConfigurationState: boolean,
): Buffer[] {
  const loginSuccess = synthesizeClientboundPacket(version, "login", "success", {
    uuid: "00000000-0000-0000-0000-000000000000",
    username: "",
    properties: [],
  });
  if (!hasConfigurationState || firstState === "configuration") return [loginSuccess];
  return [
    loginSuccess,
    synthesizeClientboundPacket(version, "configuration", "finish_configuration", {}),
  ];
}

/**
 * Build a ReplayMod `.mcpr` ZIP (format version 14) from one session's
 * captured packets. ReplayMod stores a single clientbound packet stream, so
 * outgoing, status/handshake, metadata-only, and login encryption/compression
 * packets are omitted and counted.
 */
export async function buildMcprReplay(input: BuildMcprInput): Promise<BuiltMcprReplay> {
  const version = input.session.version;
  const protocolVersion = getProtocolVersion(version);
  const omitted = countMcprOmissions(input.packets);
  const omittedPackets =
    omitted.outgoing + omitted.metadataOnly + omitted.otherState + omitted.loginHandshake;
  const recordable = input.packets.filter(isMcprRecordablePacket);
  if (recordable.length === 0) {
    throw new CaptureFileError(
      "This session has no clientbound login, configuration, or play packets with retained payloads to export for ReplayMod.",
      "invalid_capture_file",
    );
  }
  for (const packet of recordable) {
    if (packet.version !== version) {
      throw new CaptureFileError(
        `Session ${input.session.id} mixes Java versions (${version} and ${packet.version}); ReplayMod replays require one protocol version.`,
        "invalid_capture_file",
      );
    }
    if (packet.raw.length !== packet.length) {
      throw new CaptureFileError(
        `Packet ${packet.name} has a length mismatch while building the replay.`,
        "invalid_capture_file",
      );
    }
  }

  const firstTimestamp = recordable.reduce(
    (minimum, packet) => Math.min(minimum, packet.timestamp),
    recordable[0]?.timestamp ?? 0,
  );
  const sessionStart = Number.isFinite(input.session.startedAt)
    ? Math.min(input.session.startedAt, firstTimestamp)
    : firstTimestamp;
  const date = Math.max(0, Math.floor(sessionStart));
  const recordingParts: Buffer[] = [];
  let previousOffset = 0;
  let durationMs = 0;
  const appendFrame = (offset: number, raw: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeInt32BE(offset, 0);
    header.writeInt32BE(raw.length, 4);
    recordingParts.push(header, raw);
  };

  // ReplayMod format v14 starts in LOGIN. When a capture only has clientbound
  // configuration/play packets, prepend the same synthetic LoginSuccess (and
  // configuration finish for 1.20.2+) that ReplayStudio's writer emits.
  const hasConfigurationState = Boolean(
    loadVersionData(version).supportFeature("hasConfigurationState"),
  );
  const startsWithLoginSuccess = recordable.some(
    (packet) => packet.state === "login" && payloadBasePacketName(packet.name) === "success",
  );
  const firstState = recordable[0]?.state ?? "play";
  const synthetic =
    startsWithLoginSuccess || firstState === "login"
      ? []
      : syntheticLoginPackets(version, firstState, hasConfigurationState);
  for (const raw of synthetic) appendFrame(0, raw);

  for (const packet of recordable) {
    let offset = Math.max(0, Math.floor(packet.timestamp - date));
    // Keep the stream non-decreasing even if the system clock stepped backward.
    if (offset < previousOffset) offset = previousOffset;
    if (offset > MAX_INT32) {
      throw new CaptureFileError(
        "This session is too long to export as a ReplayMod replay (timestamps exceed 32-bit milliseconds).",
        "capture_too_large",
      );
    }
    previousOffset = offset;
    durationMs = offset;
    appendFrame(offset, packet.raw);
  }

  const serverName = formatServerName(input.session.targetHost, input.session.targetPort);
  const metadata: McprMetadata = {
    singleplayer: false,
    serverName,
    duration: durationMs,
    date,
    mcversion: version,
    fileFormat: "MCPR",
    fileFormatVersion: MCPR_FILE_FORMAT_VERSION,
    protocol: protocolVersion,
    generator: CAPTURE_GENERATOR,
    selfId: -1,
    players: [],
  };
  const buffer = await writeZip(
    [
      {
        name: MCPR_RECORDING_ENTRY,
        data: Buffer.concat(recordingParts),
        compress: true,
      },
      {
        name: MCPR_METADATA_ENTRY,
        data: Buffer.from(JSON.stringify(metadata), "utf8"),
        compress: true,
      },
    ],
    { modifiedAt: input.now ?? Math.max(date, firstTimestamp) },
  );

  return {
    buffer,
    version,
    protocol: protocolVersion,
    packetCount: recordable.length + synthetic.length,
    omittedPackets,
    omissions: omitted,
    syntheticPackets: synthetic.length,
    durationMs,
    date,
    serverName,
  };
}

/**
 * Parse a ReplayMod `.mcpr` archive into clientbound packets. Supports the
 * version 14 login -> configuration -> play stream (and older play-only
 * recordings), tracks clientbound state transitions, and recovers a complete
 * prefix if the recording stream ends mid-packet.
 */
export async function parseMcprReplay(data: Buffer): Promise<ParsedMcprReplay> {
  if (data.length > MAX_CAPTURE_IMPORT_FILE_BYTES) {
    throw new CaptureFileError(
      "ReplayMod file is too large to import (limit 512 MiB).",
      "capture_too_large",
    );
  }
  let entries: Map<string, Buffer>;
  try {
    entries = await readZip(data, {
      maxEntryBytes: MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES,
      maxTotalBytes: MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES,
    });
  } catch (error) {
    throw new CaptureFileError(
      `Invalid ReplayMod replay: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const metadataRaw = entries.get(MCPR_METADATA_ENTRY);
  if (!metadataRaw) throw new CaptureFileError("ReplayMod archive is missing metaData.json.");
  const recording = entries.get(MCPR_RECORDING_ENTRY);
  if (!recording) throw new CaptureFileError("ReplayMod archive is missing recording.tmcpr.");

  const { metadata, version, protocol, date, serverName, fileFormatVersion } =
    parseMcprMetadata(metadataRaw);
  const warnings: string[] = [];
  const packets: CaptureArchivePacket[] = [];
  const decoder = new IncomingDecoder(version);
  const hasConfigurationState = Boolean(
    loadVersionData(version).supportFeature("hasConfigurationState"),
  );
  let state: ProtocolState = fileFormatVersion >= MCPR_FILE_FORMAT_VERSION ? "login" : "play";
  let cursor = 0;
  let totalRawBytes = 0;

  while (cursor < recording.length) {
    if (recording.length - cursor < 8) {
      warnings.push(
        `Replay recording ended with an incomplete packet header; recovered ${packets.length} packets.`,
      );
      break;
    }
    const time = recording.readInt32BE(cursor);
    const length = recording.readInt32BE(cursor + 4);
    cursor += 8;
    if (time === -1 || length === -1) break;
    if (time < 0 || length < 0) {
      warnings.push(
        `Replay recording contains an invalid packet header at byte ${cursor - 8}; recovered ${packets.length} packets.`,
      );
      break;
    }
    if (length === 0) continue;
    if (length > MAX_CAPTURE_IMPORT_RAW_BYTES || cursor + length > recording.length) {
      warnings.push(
        `Replay recording ended with an incomplete packet; recovered ${packets.length} packets.`,
      );
      break;
    }
    if (packets.length >= MAX_CAPTURE_IMPORT_PACKETS) {
      throw new CaptureFileError(
        `Replay contains more than ${MAX_CAPTURE_IMPORT_PACKETS.toLocaleString()} packets, the Cheese workbench limit.`,
        "capture_too_large",
      );
    }
    totalRawBytes += length;
    if (totalRawBytes > MAX_CAPTURE_IMPORT_RAW_BYTES) {
      throw new CaptureFileError(
        "Replay payloads exceed the 64 MiB import limit.",
        "capture_too_large",
      );
    }
    const raw = Buffer.from(recording.subarray(cursor, cursor + length));
    cursor += length;
    const decoded = decoder.decode(state, raw);
    const timestamp = date + time;
    if (!Number.isSafeInteger(timestamp)) {
      throw new CaptureFileError("Replay packet timestamps exceed the supported date range.");
    }
    packets.push({
      sessionId: 0,
      direction: "incoming",
      state,
      version,
      packetId: decoded.packetId,
      name: decoded.name,
      provenance: { kind: "relayed" },
      ...(decoded.validity ? { validity: decoded.validity } : {}),
      ...(decoded.diagnostic ? { diagnostic: decoded.diagnostic } : {}),
      length: raw.length,
      timestamp,
      raw,
      data: decoded.data,
    });

    const baseName = payloadBasePacketName(decoded.baseName);
    if (state === "login" && baseName === "success") {
      state = hasConfigurationState ? "configuration" : "play";
    } else if (state === "configuration" && baseName === "finish_configuration") {
      state = "play";
    } else if (state === "play" && baseName === "start_configuration") {
      state = "configuration";
    }
  }

  return {
    metadata,
    version,
    protocol,
    date,
    serverName,
    packets,
    warnings,
  };
}
