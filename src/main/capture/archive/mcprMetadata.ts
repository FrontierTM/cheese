import { isRecord } from "@shared/validation/guards";
import { getProtocolVersion, getVersionCatalog, isSupportedVersion } from "@/main/protocol/catalog";
import { CaptureFileError } from "./captureFile";

export const MAX_INT32 = 0x7fffffff;

export interface McprMetadata extends Record<string, unknown> {
  singleplayer: boolean;
  serverName: string;
  duration: number;
  date: number;
  mcversion: string;
  fileFormat: "MCPR";
  fileFormatVersion: number;
  protocol: number;
  generator: string;
  selfId: number;
  players: string[];
}

export function resolveReplayVersion(protocolVersion: number, mcversion: unknown): string {
  if (
    typeof mcversion === "string" &&
    isSupportedVersion(mcversion) &&
    getProtocolVersion(mcversion) === protocolVersion
  ) {
    return mcversion;
  }
  for (const version of getVersionCatalog().versions) {
    try {
      if (getProtocolVersion(version) === protocolVersion) return version;
    } catch {
      // Skip catalog entries without usable protocol data.
    }
  }
  throw new CaptureFileError(
    `ReplayMod protocol ${protocolVersion} is not supported by Cheese. Update the protocol catalog or import a Cheese capture instead.`,
  );
}

export function parseMcprMetadata(raw: Buffer): {
  metadata: McprMetadata;
  version: string;
  protocol: number;
  date: number;
  serverName: string;
  fileFormatVersion: number;
} {
  let value: unknown;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new CaptureFileError("ReplayMod metaData.json is not valid JSON.");
  }
  if (!isRecord(value)) throw new CaptureFileError("ReplayMod metaData.json is malformed.");
  if (typeof value.fileFormat !== "string" || value.fileFormat.toUpperCase() !== "MCPR") {
    throw new CaptureFileError('ReplayMod metadata is missing fileFormat "MCPR".');
  }
  if (
    typeof value.protocol !== "number" ||
    !Number.isSafeInteger(value.protocol) ||
    value.protocol <= 0
  ) {
    throw new CaptureFileError("ReplayMod metadata has an invalid protocol version.");
  }
  const fileFormatVersion =
    typeof value.fileFormatVersion === "number" &&
    Number.isSafeInteger(value.fileFormatVersion) &&
    value.fileFormatVersion >= 0
      ? value.fileFormatVersion
      : 0;
  const date =
    typeof value.date === "number" && Number.isFinite(value.date) && value.date >= 0
      ? Math.floor(value.date)
      : 0;
  const serverName =
    typeof value.serverName === "string" && value.serverName.length <= 512
      ? value.serverName
      : "ReplayMod replay";
  if (typeof value.mcversion !== "string" || value.mcversion.length > 64) {
    value.mcversion = "";
  }
  const version = resolveReplayVersion(value.protocol, value.mcversion);
  const protocol = getProtocolVersion(version);
  const duration =
    typeof value.duration === "number" && Number.isFinite(value.duration) && value.duration >= 0
      ? Math.min(MAX_INT32, Math.floor(value.duration))
      : 0;
  const generator =
    typeof value.generator === "string" && value.generator.length <= 160
      ? value.generator
      : "ReplayMod";
  const players =
    Array.isArray(value.players) &&
    value.players.length <= 10_000 &&
    value.players.every((entry) => typeof entry === "string" && entry.length <= 64)
      ? (value.players as string[])
      : [];
  const metadata: McprMetadata = {
    singleplayer: value.singleplayer === true,
    serverName,
    duration,
    date,
    mcversion: version,
    fileFormat: "MCPR",
    fileFormatVersion,
    protocol,
    generator,
    selfId:
      typeof value.selfId === "number" && Number.isSafeInteger(value.selfId) ? value.selfId : -1,
    players,
  };
  return { metadata, version, protocol, date, serverName, fileFormatVersion };
}
