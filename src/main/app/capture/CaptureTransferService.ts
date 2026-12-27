import {
  type CaptureExportResult,
  type CaptureImportResult,
  isMcprRecordablePacket,
  readCaptureExportInput,
  readCaptureImportInput,
} from "@shared/contracts/captureFiles";
import {
  captureExportBaseName,
  type ExportTextFileResult,
  packetExportBaseName,
  readExportDirectoryField,
  readExportTextFileInput,
  replayExportBaseName,
} from "@shared/contracts/exports";
import type { ActionResult } from "@shared/contracts/models";
import { fail, ok } from "@/main/actionResult";
import {
  invalidPacketIdFailure,
  isValidPacketId,
  metadataOnlyFailure,
} from "@/main/app/packets/packetAccess";
import {
  buildCaptureFile,
  CaptureFileError,
  type CaptureFileSession,
} from "@/main/capture/archive/captureFile";
import { buildMcprReplay } from "@/main/capture/archive/mcpr";
import type { PacketStore } from "@/main/capture/PacketStore";
import type { SessionStartInfo } from "@/main/proxy/ProxyServer";
import { applyImportedCapture } from "./captureImportApply";
import { parseCaptureImportData, readCaptureImportFile } from "./captureImportReader";
import {
  buildCaptureFileSessions,
  buildSavedPacketDocument,
  packetsToCaptureArchive,
} from "./captureTransferHelpers";
import { resolveExportDirectory, writeUniqueFile } from "./exportFiles";

export interface CaptureTransferServiceOptions {
  packetStore: PacketStore;
  downloadsDir: string;
  now: () => number;
  /** Reset capture-time filter counters/alerts when a replacement import clears the capture. */
  resetCapturePolicyState: () => void;
  /** Suppress per-add store events while an import applies atomically. */
  setSuppressStoreEvents: (suppressed: boolean) => void;
}

/**
 * Owns capture persistence: single-packet saves, whole-capture/replay export,
 * capture/replay import, and the in-memory session metadata used by exports.
 */
export class CaptureTransferService {
  private readonly captureSessions = new Map<number, CaptureFileSession>();
  private readonly packetStore: PacketStore;
  private readonly downloadsDir: string;
  private readonly now: () => number;
  private readonly resetCapturePolicyState: () => void;
  private readonly setSuppressStoreEvents: (suppressed: boolean) => void;

  constructor(options: CaptureTransferServiceOptions) {
    this.packetStore = options.packetStore;
    this.downloadsDir = options.downloadsDir;
    this.now = options.now;
    this.resetCapturePolicyState = options.resetCapturePolicyState;
    this.setSuppressStoreEvents = options.setSuppressStoreEvents;
  }

  sessionStarted(session: SessionStartInfo, startedAt: number): void {
    this.captureSessions.set(session.sessionId, {
      id: session.sessionId,
      version: session.version,
      targetHost: session.targetHost,
      targetPort: session.targetPort,
      startedAt,
    });
  }

  sessionEnded(sessionId: number, endedAt: number): void {
    const session = this.captureSessions.get(sessionId);
    if (session) this.captureSessions.set(sessionId, { ...session, endedAt });
  }

  pruneEndedSessions(): void {
    for (const [sessionId, session] of this.captureSessions) {
      if (session.endedAt !== undefined) this.captureSessions.delete(sessionId);
    }
  }

  async savePacket(
    id: unknown,
    directoryInput?: unknown,
  ): Promise<ActionResult<{ path: string; filename: string; directory: string }>> {
    if (!isValidPacketId(id)) return invalidPacketIdFailure();
    const unavailable = metadataOnlyFailure<{
      path: string;
      filename: string;
      directory: string;
    }>(this.packetStore, id);
    if (unavailable) return unavailable;
    const stored = this.packetStore.getRaw(id);
    if (!stored) {
      return fail(
        "packet_not_found",
        "Packet no longer available",
        "This packet was removed from the capture before it could be saved.",
      );
    }

    const directoryField = readExportDirectoryField(directoryInput);
    if (!directoryField.ok) {
      return fail("invalid_export_location", "Could not save packet", directoryField.message);
    }
    const resolved = resolveExportDirectory(this.downloadsDir, directoryField.directory);
    if (!resolved.ok) {
      return fail("invalid_export_location", "Could not save packet", resolved.message);
    }
    const { directory, label } = resolved.target;
    const baseName = packetExportBaseName(stored.summary.id, stored.summary.name);
    const document = buildSavedPacketDocument(
      { ...stored.summary, raw: stored.raw, data: stored.data },
      this.now(),
    );

    try {
      const written = await writeUniqueFile(
        directory,
        baseName,
        "json",
        Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8"),
      );
      if (!written) {
        return fail(
          "save_failed",
          "Could not save packet",
          `Too many saved packets with this name already exist in ${label}.`,
          "Choose a different folder or remove older saved packets.",
        );
      }
      return ok({ ...written, directory });
    } catch (error) {
      return fail(
        "save_failed",
        "Could not save packet",
        `Cheese could not write the packet file to ${label}.`,
        "Check that the folder is writable.",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async exportCapture(input: unknown): Promise<ActionResult<CaptureExportResult>> {
    const parsed = readCaptureExportInput(input);
    if (!parsed.ok) {
      return fail("invalid_export", "Could not export capture", parsed.message);
    }
    const resolved = resolveExportDirectory(this.downloadsDir, parsed.input.directory ?? null);
    if (!resolved.ok) {
      return fail("invalid_export_location", "Could not export capture", resolved.message);
    }
    const { directory, label } = resolved.target;
    this.packetStore.flush();
    const packets = packetsToCaptureArchive(this.packetStore.listStored());
    const now = this.now();

    if (parsed.input.format === "cheese") {
      if (packets.length === 0) {
        return fail(
          "no_packets",
          "Nothing to export",
          "Capture a few packets before exporting a Cheese capture.",
        );
      }
      const sessions = buildCaptureFileSessions(packets, this.captureSessions);
      try {
        const buffer = await buildCaptureFile({
          packets,
          sessions,
          exportedAt: new Date(now).toISOString(),
        });
        const written = await writeUniqueFile(
          directory,
          captureExportBaseName(now),
          "cheese",
          buffer,
        );
        if (!written) {
          return fail(
            "export_failed",
            "Could not export capture",
            `Too many captures with this timestamp already exist in ${label}.`,
            "Try again in a second, choose another folder, or remove older exports.",
          );
        }
        return ok({
          format: "cheese",
          path: written.path,
          filename: written.filename,
          directory,
          packetCount: packets.length,
          sessionCount: sessions.length,
          metadataOnlyCount: packets.filter((packet) => packet.metadataOnly === true).length,
          sizeBytes: buffer.length,
        });
      } catch (error) {
        return this.exportFailure(error, label);
      }
    }

    const sessionId = parsed.input.sessionId as number;
    const sessionPackets = packets.filter((packet) => packet.sessionId === sessionId);
    if (sessionPackets.length === 0) {
      return fail(
        "session_not_found",
        "Session not found",
        "That session is no longer in the capture, so it can't be exported as a replay.",
      );
    }
    if (!sessionPackets.some(isMcprRecordablePacket)) {
      return fail(
        "no_replay_packets",
        "Nothing to replay",
        "This session has no clientbound login, configuration, or play packets with retained payloads to export for ReplayMod.",
        "Cheese captures keep both directions and metadata-only rows; export the full capture as .cheese instead.",
      );
    }
    const session =
      this.captureSessions.get(sessionId) ??
      ({
        id: sessionId,
        version: sessionPackets[0]?.version ?? "",
        targetHost: "",
        targetPort: 0,
        startedAt: sessionPackets.reduce(
          (minimum, packet) => Math.min(minimum, packet.timestamp),
          sessionPackets[0]?.timestamp ?? 0,
        ),
      } satisfies CaptureFileSession);
    try {
      const built = await buildMcprReplay({
        packets: sessionPackets,
        session,
        now,
      });
      const written = await writeUniqueFile(
        directory,
        replayExportBaseName(built.version, now),
        "mcpr",
        built.buffer,
      );
      if (!written) {
        return fail(
          "export_failed",
          "Could not export replay",
          `Too many replays with this timestamp already exist in ${label}.`,
          "Try again in a second, choose another folder, or remove older exports.",
        );
      }
      return ok({
        format: "mcpr",
        path: written.path,
        filename: written.filename,
        directory,
        packetCount: built.packetCount,
        sessionCount: 1,
        sessionId,
        version: built.version,
        protocol: built.protocol,
        durationMs: built.durationMs,
        omittedPackets: built.omittedPackets,
        omissions: built.omissions,
        syntheticPackets: built.syntheticPackets,
        sizeBytes: built.buffer.length,
      });
    } catch (error) {
      return this.exportFailure(error, label);
    }
  }

  private exportFailure(error: unknown, folderLabel: string): ActionResult<CaptureExportResult> {
    if (error instanceof CaptureFileError) {
      if (error.code === "capture_too_large") {
        return fail("capture_too_large", "Capture is too large", error.message);
      }
      return fail(
        "export_failed",
        "Could not export capture",
        error.message,
        "Try exporting the full capture as .cheese or choose a different session.",
      );
    }
    return fail(
      "export_failed",
      "Could not export capture",
      `Cheese could not write the capture file to ${folderLabel}.`,
      "Check that the folder is writable and has enough free space.",
      error instanceof Error ? error.message : String(error),
    );
  }

  async writeExportFile(input: unknown): Promise<ActionResult<ExportTextFileResult>> {
    const parsed = readExportTextFileInput(input);
    if (!parsed.ok) {
      return fail("invalid_export", "Could not export file", parsed.message);
    }
    const resolved = resolveExportDirectory(this.downloadsDir, parsed.input.directory ?? null);
    if (!resolved.ok) {
      return fail("invalid_export_location", "Could not export file", resolved.message);
    }
    const { directory, label } = resolved.target;
    const data = Buffer.from(parsed.input.content, "utf8");
    try {
      const written = await writeUniqueFile(
        directory,
        parsed.input.baseName,
        parsed.input.extension,
        data,
      );
      if (!written) {
        return fail(
          "export_failed",
          "Could not export file",
          `Too many files named ${parsed.input.baseName} already exist in ${label}.`,
          "Try again in a second, choose another folder, or remove older exports.",
        );
      }
      return ok({ ...written, directory, sizeBytes: data.length });
    } catch (error) {
      return fail(
        "export_failed",
        "Could not export file",
        `Cheese could not write the file to ${label}.`,
        "Check that the folder is writable and has enough free space.",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async importCapture(input: unknown): Promise<ActionResult<CaptureImportResult>> {
    const parsed = readCaptureImportInput(input);
    if (!parsed.ok) {
      return fail("invalid_import", "Could not import capture", parsed.message);
    }
    const file = await readCaptureImportFile(parsed.input.path);
    if (!file.ok) return file;
    const imported = await parseCaptureImportData(file.data);
    if (!imported.ok) return imported;
    return applyImportedCapture(imported.data, parsed.input.mode, {
      packetStore: this.packetStore,
      captureSessions: this.captureSessions,
      resetCapturePolicyState: this.resetCapturePolicyState,
      setSuppressStoreEvents: this.setSuppressStoreEvents,
    });
  }
}
