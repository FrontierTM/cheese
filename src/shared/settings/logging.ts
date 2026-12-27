import { hasControlCharacters, isRecord } from "@shared/validation/guards";

export const LOG_FILE_FORMATS = ["text", "jsonl"] as const;

export type LogFileFormat = (typeof LOG_FILE_FORMATS)[number];

export const DEFAULT_LOG_DIRECTORY = "logs";
export const MAX_LOG_DIRECTORY_LENGTH = 512;
export const MIN_LOG_FILE_SIZE_MB = 1;
export const MAX_LOG_FILE_SIZE_MB = 256;
export const DEFAULT_LOG_FILE_SIZE_MB = 16;

/**
 * User-configured packet log sink settings, persisted in `preferences.json`
 * under `logging`. File saving is opt-in and disabled by default.
 */
export interface LogSettings {
  fileEnabled: boolean;
  /** Optional folder path; empty uses `<dataDir>/logs`. Relative paths resolve from dataDir. */
  directory: string;
  format: LogFileFormat;
  /** Include sanitized decoded packet JSON (only when capture detail is full). */
  includeDecoded: boolean;
  /** Rotate to a new file after roughly this many megabytes. */
  maxFileSizeMb: number;
}

export const DEFAULT_LOG_SETTINGS: LogSettings = {
  fileEnabled: false,
  directory: "",
  format: "text",
  includeDecoded: false,
  maxFileSizeMb: DEFAULT_LOG_FILE_SIZE_MB,
};

/** Runtime logging info returned from main alongside preferences. */
export interface LogStatus {
  /** Absolute folder used for log files (custom directory or default `<dataDir>/logs`). */
  resolvedDirectory: string;
  /** Active file path when file saving is enabled, otherwise null. */
  filePath: string | null;
  /** Most recent file-sink error, cleared when logging is reconfigured. */
  lastError: string | null;
}

export interface LogSettingsFieldErrors {
  directory?: string;
  maxFileSizeMb?: string;
  format?: string;
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value);
}

export function isLogFileFormat(value: unknown): value is LogFileFormat {
  return typeof value === "string" && (LOG_FILE_FORMATS as readonly string[]).includes(value);
}

export function createDefaultLogSettings(): LogSettings {
  return { ...DEFAULT_LOG_SETTINGS };
}

export function sanitizeLogDirectory(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LOG_DIRECTORY_LENGTH || hasControlCharacters(trimmed)) {
    return "";
  }
  return trimmed;
}

/** Sanitize persisted or untrusted logging settings with safe defaults. */
export function sanitizeLogSettings(value: unknown): LogSettings {
  if (!isRecord(value)) return createDefaultLogSettings();
  const directory =
    typeof value.directory === "string" ? sanitizeLogDirectory(value.directory) : "";
  const maxFileSizeMb =
    isFiniteInteger(value.maxFileSizeMb) &&
    value.maxFileSizeMb >= MIN_LOG_FILE_SIZE_MB &&
    value.maxFileSizeMb <= MAX_LOG_FILE_SIZE_MB
      ? value.maxFileSizeMb
      : DEFAULT_LOG_FILE_SIZE_MB;
  return {
    fileEnabled: typeof value.fileEnabled === "boolean" ? value.fileEnabled : false,
    directory,
    format: isLogFileFormat(value.format) ? value.format : "text",
    includeDecoded: typeof value.includeDecoded === "boolean" ? value.includeDecoded : false,
    maxFileSizeMb,
  };
}

export function validateLogSettings(settings: LogSettings): LogSettingsFieldErrors {
  const errors: LogSettingsFieldErrors = {};
  const directory = settings.directory.trim();
  if (directory.length > MAX_LOG_DIRECTORY_LENGTH || hasControlCharacters(directory)) {
    errors.directory = `Log folder must be a single-line path under ${MAX_LOG_DIRECTORY_LENGTH} characters.`;
  }
  if (!isLogFileFormat(settings.format)) {
    errors.format = "Choose Text or JSON Lines for the log format.";
  }
  if (
    !isFiniteInteger(settings.maxFileSizeMb) ||
    settings.maxFileSizeMb < MIN_LOG_FILE_SIZE_MB ||
    settings.maxFileSizeMb > MAX_LOG_FILE_SIZE_MB
  ) {
    errors.maxFileSizeMb = `Keep the max log file size between ${MIN_LOG_FILE_SIZE_MB} and ${MAX_LOG_FILE_SIZE_MB} MB.`;
  }
  return errors;
}

/**
 * Strictly validate an RPC logging-settings payload. Unlike disk sanitization,
 * malformed input is rejected with a readable error instead of silently replaced.
 */
export function readLogSettingsInput(
  value: unknown,
): { ok: true; settings: LogSettings } | { ok: false; message: string } {
  if (!isRecord(value)) {
    return { ok: false, message: "Logging settings are malformed." };
  }
  const { fileEnabled, directory, format, includeDecoded, maxFileSizeMb } = value;
  if (
    typeof fileEnabled !== "boolean" ||
    typeof directory !== "string" ||
    typeof includeDecoded !== "boolean" ||
    !isFiniteInteger(maxFileSizeMb)
  ) {
    return { ok: false, message: "Logging settings are malformed." };
  }
  if (!isLogFileFormat(format)) {
    return { ok: false, message: "Choose Text or JSON Lines for the log format." };
  }
  const settings: LogSettings = {
    fileEnabled,
    directory: directory.trim(),
    format,
    includeDecoded,
    maxFileSizeMb,
  };
  const message = Object.values(validateLogSettings(settings)).find(Boolean);
  if (message) return { ok: false, message };
  return { ok: true, settings };
}

/** Sanitize runtime logging status returned by main. */
export function sanitizeLogStatus(value: unknown): LogStatus {
  if (!isRecord(value)) {
    return { resolvedDirectory: "", filePath: null, lastError: null };
  }
  return {
    resolvedDirectory: typeof value.resolvedDirectory === "string" ? value.resolvedDirectory : "",
    filePath: typeof value.filePath === "string" && value.filePath ? value.filePath : null,
    lastError: typeof value.lastError === "string" && value.lastError ? value.lastError : null,
  };
}
