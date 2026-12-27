import { readFile, stat } from "node:fs/promises";
import {
  type CaptureImportFormat,
  MAX_CAPTURE_IMPORT_FILE_BYTES,
} from "@shared/contracts/captureFiles";
import type { ActionResult } from "@shared/contracts/models";
import { fail, ok } from "@/main/actionResult";
import {
  CAPTURE_FILE_MAGIC,
  type CaptureArchivePacket,
  CaptureFileError,
  type CaptureFileSession,
  parseCaptureFile,
} from "@/main/capture/archive/captureFile";
import { parseMcprReplay } from "@/main/capture/archive/mcpr";
import { parseReplayServerName } from "./replayServerName";

export interface ParsedCaptureImport {
  format: CaptureImportFormat;
  sessions: CaptureFileSession[];
  packets: CaptureArchivePacket[];
  warnings: string[];
  sourceVersion?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read a selected capture/replay file, enforcing the import size limit. */
export async function readCaptureImportFile(path: string): Promise<ActionResult<Buffer>> {
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      return fail(
        "capture_read_failed",
        "Could not read capture file",
        "The selected path is not a file.",
        "Choose a .cheese capture or .mcpr replay exported from Cheese.",
      );
    }
    if (!Number.isFinite(info.size) || info.size > MAX_CAPTURE_IMPORT_FILE_BYTES) {
      return fail(
        "capture_too_large",
        "Capture file is too large",
        "Cheese can import capture files up to 512 MiB.",
      );
    }
    return ok(await readFile(path));
  } catch (error) {
    return fail(
      "capture_read_failed",
      "Could not read capture file",
      "Cheese couldn't open that file.",
      "Check that the file still exists and is readable.",
      errorMessage(error),
    );
  }
}

/** Detect and parse a `.cheese` or ReplayMod `.mcpr` file from its header bytes. */
export async function parseCaptureImportData(
  data: Buffer,
): Promise<ActionResult<ParsedCaptureImport>> {
  try {
    if (
      data.length >= CAPTURE_FILE_MAGIC.length &&
      data.subarray(0, CAPTURE_FILE_MAGIC.length).equals(CAPTURE_FILE_MAGIC)
    ) {
      const parsedFile = await parseCaptureFile(data);
      return ok({
        format: "cheese",
        sessions: parsedFile.sessions,
        packets: parsedFile.packets,
        warnings: parsedFile.warnings,
      });
    }
    if (data.length >= 4 && data.readUInt32LE(0) === 0x04034b50) {
      const parsedReplay = await parseMcprReplay(data);
      const target = parseReplayServerName(parsedReplay.serverName);
      return ok({
        format: "mcpr",
        sessions: [
          {
            id: 0,
            version: parsedReplay.version,
            targetHost: target.host,
            targetPort: target.port,
            startedAt: parsedReplay.date,
          },
        ],
        packets: parsedReplay.packets,
        warnings: parsedReplay.warnings,
        sourceVersion: parsedReplay.version,
      });
    }
    return fail(
      "invalid_capture_file",
      "Unsupported capture file",
      "Choose a Cheese .cheese capture or a ReplayMod .mcpr replay.",
      "The file does not start with a recognised capture or ZIP header.",
    );
  } catch (error) {
    if (error instanceof CaptureFileError) {
      if (error.code === "capture_too_large") {
        return fail("capture_too_large", "Capture is too large", error.message);
      }
      return fail(
        "invalid_capture_file",
        "Could not import capture",
        error.message,
        "Choose a Cheese .cheese capture or a valid ReplayMod .mcpr replay.",
      );
    }
    return fail(
      "import_failed",
      "Could not import capture",
      "Cheese couldn't read that capture file.",
      "Check that the file is complete and try again.",
      errorMessage(error),
    );
  }
}
