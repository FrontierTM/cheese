/** Export-location and text-file export contracts shared by main and renderer. */

import { hasControlCharacters } from "@shared/validation/guards";
import sanitizeFilename from "sanitize-filename";

export const DEFAULT_EXPORT_LOCATION_LABEL = "Downloads/Cheese";
export const MAX_EXPORT_DIRECTORY_LENGTH = 4096;
export const MAX_EXPORT_TEXT_BYTES = 16 * 1024 * 1024;
export const EXPORT_FILE_BASE_NAME_MAX_LENGTH = 120;
export const EXPORT_TEXT_EXTENSIONS = ["json", "md", "txt"] as const;

export type ExportTextExtension = (typeof EXPORT_TEXT_EXTENSIONS)[number];

export interface ExportTextFileInput {
  baseName: string;
  extension: ExportTextExtension;
  content: string;
  /** Absolute folder path (or `~` path); omitted/blank means Downloads/Cheese. */
  directory?: string;
}

export interface ExportTextFileResult {
  path: string;
  filename: string;
  directory: string;
  sizeBytes: number;
}

export type ExportDirectoryFieldResult =
  { ok: true; directory: string | null } | { ok: false; message: string };

export type ReadExportTextFileInputResult =
  { ok: true; input: ExportTextFileInput } | { ok: false; message: string };

/** Whether a folder path is rooted on Windows, macOS/Linux, or starts at `~`. */
export function isExportDirectoryPath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === "~") return true;
  return /^(?:[a-zA-Z]:[\\/]|\/|\\\\|~[\\/])/.test(trimmed);
}

/**
 * Validate an optional export directory from untrusted input. Blank values
 * mean "use the default Downloads/Cheese folder".
 */
export function readExportDirectoryField(value: unknown): ExportDirectoryFieldResult {
  if (value === undefined || value === null) return { ok: true, directory: null };
  if (typeof value !== "string") {
    return { ok: false, message: "The export folder must be a folder path." };
  }
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, directory: null };
  if (trimmed.length > MAX_EXPORT_DIRECTORY_LENGTH) {
    return { ok: false, message: "The export folder path is too long." };
  }
  if (hasControlCharacters(trimmed)) {
    return { ok: false, message: "The export folder path contains invalid characters." };
  }
  if (!isExportDirectoryPath(trimmed)) {
    return {
      ok: false,
      message:
        "Enter an absolute folder path, or leave it blank to use Downloads/Cheese. Relative paths aren't supported.",
    };
  }
  return { ok: true, directory: trimmed };
}

/** Safe single path segment for generated export filenames. */
export function safeExportFilePart(value: string, fallback = "export"): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

/** UTC timestamp used in capture, replay, and JSON export filenames. */
export function exportFileTimestamp(ms: number = Date.now()): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 19).replaceAll(":", "")}`;
}

export function captureExportBaseName(ms: number = Date.now()): string {
  return `capture-${exportFileTimestamp(ms)}`;
}

export function replayExportBaseName(version: string, ms: number = Date.now()): string {
  return `replay-${safeExportFilePart(version, "java")}-${exportFileTimestamp(ms)}`;
}

export function packetExportBaseName(id: number, name: string): string {
  return `packet-${String(id).padStart(5, "0")}-${safeExportFilePart(name, "packet")}`;
}

export function filtersExportBaseName(ms: number = Date.now()): string {
  return `filters-${exportFileTimestamp(ms)}`;
}

export function filterExportBaseName(name: string, ms: number = Date.now()): string {
  return `filter-${safeExportFilePart(name, "filter")}-${exportFileTimestamp(ms)}`;
}

export function codecsExportBaseName(ms: number = Date.now()): string {
  return `codecs-${exportFileTimestamp(ms)}`;
}

export function codecExportBaseName(id: string, ms: number = Date.now()): string {
  return `codec-${safeExportFilePart(id, "codec")}-${exportFileTimestamp(ms)}`;
}

export function statsReportExportBaseName(scopeLabel: string, ms: number = Date.now()): string {
  return `stats-${safeExportFilePart(scopeLabel, "report")}-${exportFileTimestamp(ms)}`;
}

function isSafeBaseName(value: string): boolean {
  if (!value || value.length > EXPORT_FILE_BASE_NAME_MAX_LENGTH) return false;
  return sanitizeFilename(value) === value;
}

export function readExportTextFileInput(value: unknown): ReadExportTextFileInputResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "The export request is malformed." };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.baseName !== "string") {
    return { ok: false, message: "Choose a file name for the export." };
  }
  const baseName = record.baseName.trim();
  if (!isSafeBaseName(baseName)) {
    return {
      ok: false,
      message:
        "The export file name is invalid. Use letters, numbers, spaces, dashes, or underscores.",
    };
  }
  if (
    typeof record.extension !== "string" ||
    !(EXPORT_TEXT_EXTENSIONS as readonly string[]).includes(record.extension)
  ) {
    return { ok: false, message: "Choose JSON, Markdown, or text as the export file type." };
  }
  if (typeof record.content !== "string") {
    return { ok: false, message: "The export content is missing." };
  }
  const sizeBytes = new TextEncoder().encode(record.content).length;
  if (sizeBytes > MAX_EXPORT_TEXT_BYTES) {
    return { ok: false, message: "The export is too large to write to a file." };
  }
  const directory = readExportDirectoryField(record.directory);
  if (!directory.ok) return directory;
  return {
    ok: true,
    input: {
      baseName,
      extension: record.extension as ExportTextExtension,
      content: record.content,
      ...(directory.directory ? { directory: directory.directory } : {}),
    },
  };
}
