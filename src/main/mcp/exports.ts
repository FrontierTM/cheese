import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { CODEC_MANIFEST_FORMAT, stripCodecForExport } from "@shared/codecs";
import { CAPTURE_GENERATOR, summarizeMcprSessions } from "@shared/contracts/captureFiles";
import {
  codecsExportBaseName,
  exportFileTimestamp,
  filtersExportBaseName,
  readExportDirectoryField,
  statsReportExportBaseName,
} from "@shared/contracts/exports";
import type { ActionResult, AppError, PacketSummary } from "@shared/contracts/models";
import { FILTERS_EXPORT_FORMAT, stripRuleForExport } from "@shared/filters/filters";
import { SCRIPTS_EXPORT_FORMAT } from "@shared/scripts";
import { fail, ok } from "@/main/actionResult";
import type { AppService } from "@/main/app/AppService";
import { resolveExportDirectory, writeUniqueFile } from "@/main/app/capture/exportFiles";
import type { StoredPacket } from "@/main/capture/PacketStore";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { computeCaptureStats } from "@/renderer/lib/stats/statsCompute";
import { buildStatsReport } from "@/renderer/lib/stats/statsReport";

export const EVERYTHING_EXPORT_FORMAT = "cheese-everything@1";
export const PACKETS_EXPORT_FORMAT = "cheese-packets@1";

export type PacketExportFormat = "json" | "jsonl" | "csv";

export interface ExportPacketsOptions {
  format: PacketExportFormat;
  query?: string;
  sessionId?: number;
  includeDecoded: boolean;
  includeRawHex: boolean;
  directory?: string;
}

export interface ExportedFile {
  path: string;
  filename: string;
  directory: string;
  sizeBytes: number;
}

export interface ExportPacketsResult extends ExportedFile {
  format: PacketExportFormat;
  packetCount: number;
  query?: string;
  sessionId?: number;
}

export interface ExportEverythingResult {
  format: typeof EVERYTHING_EXPORT_FORMAT;
  directory: string;
  manifestPath: string;
  packetCount: number;
  sessionCount: number;
  replayCount: number;
  logFileCount: number;
  files: Array<{ path: string; bytes: number }>;
  sizeBytes: number;
  warnings: string[];
}

interface ResolvedTarget {
  directory: string;
  label: string;
}

function resolveTarget(
  backend: AppService,
  directoryInput: string | undefined,
  title: string,
): { ok: true; target: ResolvedTarget } | { ok: false; error: AppError } {
  const parsed = readExportDirectoryField(directoryInput);
  if (!parsed.ok) {
    return {
      ok: false,
      error: { code: "invalid_export_location", title, message: parsed.message },
    };
  }
  const resolved = resolveExportDirectory(backend.getDownloadsDir(), parsed.directory);
  if (!resolved.ok) {
    return {
      ok: false,
      error: { code: "invalid_export_location", title, message: resolved.message },
    };
  }
  return { ok: true, target: resolved.target };
}

function packetRecord(
  packet: StoredPacket,
  options: { includeDecoded: boolean; includeRawHex: boolean },
): Record<string, unknown> {
  const metadataOnly = packet.metadataOnly === true;
  return {
    id: packet.id,
    sessionId: packet.sessionId,
    direction: packet.direction,
    state: packet.state,
    version: packet.version,
    packetId: packet.packetId,
    packetIdHex: `0x${packet.packetId.toString(16).padStart(2, "0")}`,
    name: packet.name,
    ...(packet.channel ? { channel: packet.channel } : {}),
    ...(packet.codec ? { codec: packet.codec } : {}),
    provenance: packet.provenance,
    ...(packet.entities ? { entities: packet.entities } : {}),
    ...(packet.validity ? { validity: packet.validity } : {}),
    ...(packet.diagnostic ? { diagnostic: packet.diagnostic } : {}),
    length: packet.length,
    timestamp: packet.timestamp,
    timestampIso: new Date(packet.timestamp).toISOString(),
    ...(metadataOnly ? { metadataOnly: true } : {}),
    ...(options.includeRawHex && !metadataOnly ? { rawHex: packet.raw.toString("hex") } : {}),
    ...(options.includeDecoded && !metadataOnly ? { decoded: toJsonSafe(packet.data) } : {}),
  };
}

function csvCell(value: unknown): string {
  const text =
    value === null || value === undefined
      ? ""
      : typeof value === "string"
        ? value
        : JSON.stringify(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(records: readonly Record<string, unknown>[]): string {
  const columns = [
    "id",
    "sessionId",
    "timestamp",
    "timestampIso",
    "direction",
    "state",
    "version",
    "packetId",
    "packetIdHex",
    "name",
    "channel",
    "length",
    "metadataOnly",
    "rawHex",
    "decoded",
  ] as const;
  const lines = [columns.join(",")];
  for (const record of records) {
    lines.push(columns.map((column) => csvCell(record[column])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

function selectPackets(
  backend: AppService,
  scope: { query?: string; sessionId?: number },
): ActionResult<{ packets: StoredPacket[]; query?: string }> {
  const stored = backend.getAllStoredPackets();
  if (scope.query === undefined) {
    return ok({
      packets:
        scope.sessionId === undefined
          ? stored
          : stored.filter((packet) => packet.sessionId === scope.sessionId),
      ...(scope.query !== undefined ? { query: scope.query } : {}),
    });
  }
  const searched = backend.searchPackets(scope.query);
  if (!searched.ok) return searched;
  const matchIds = new Set(searched.data.matches.map((match) => match.id));
  return ok({
    packets: stored.filter(
      (packet) =>
        matchIds.has(packet.id) &&
        (scope.sessionId === undefined || packet.sessionId === scope.sessionId),
    ),
    query: searched.data.query,
  });
}

/** Export captured packets as JSON, JSON Lines, or CSV under the export folder. */
export async function exportPacketsFile(
  backend: AppService,
  options: ExportPacketsOptions,
): Promise<ActionResult<ExportPacketsResult>> {
  const target = resolveTarget(backend, options.directory, "Could not export packets");
  if (!target.ok) return { ok: false, error: target.error };
  const selected = selectPackets(backend, {
    ...(options.query !== undefined ? { query: options.query } : {}),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
  });
  if (!selected.ok) return { ok: false, error: selected.error };

  const now = Date.now();
  const exportedAt = new Date(now).toISOString();
  const records = selected.data.packets.map((packet) =>
    packetRecord(packet, {
      includeDecoded: options.includeDecoded,
      includeRawHex: options.includeRawHex,
    }),
  );

  let content: string;
  if (options.format === "json") {
    content = `${JSON.stringify(
      {
        format: PACKETS_EXPORT_FORMAT,
        exportedAt,
        ...(selected.data.query !== undefined ? { query: selected.data.query } : {}),
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
        packetCount: records.length,
        packets: records,
      },
      null,
      2,
    )}\n`;
  } else if (options.format === "jsonl") {
    content = records.map((record) => JSON.stringify(record)).join("\n");
    if (records.length > 0) content += "\n";
  } else {
    content = toCsv(records);
  }

  const extension = options.format === "jsonl" ? "jsonl" : options.format;
  const baseName = `packets-${exportFileTimestamp(now)}`;
  try {
    const written = await writeUniqueFile(
      target.target.directory,
      baseName,
      extension,
      Buffer.from(content, "utf8"),
    );
    if (!written) {
      return fail(
        "export_failed",
        "Could not export packets",
        `Too many packet exports with this timestamp already exist in ${target.target.label}.`,
        "Try again in a second, choose another folder, or remove older exports.",
      );
    }
    return ok({
      format: options.format,
      ...written,
      directory: target.target.directory,
      packetCount: records.length,
      ...(selected.data.query !== undefined ? { query: selected.data.query } : {}),
      ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
      sizeBytes: Buffer.byteLength(content, "utf8"),
    });
  } catch (error) {
    return fail(
      "export_failed",
      "Could not export packets",
      `Cheese could not write the packet export to ${target.target.label}.`,
      "Check that the folder is writable and has enough free space.",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Export the current capture stats as JSON or a Markdown report. */
export async function exportStatsFile(
  backend: AppService,
  options: {
    sessionId?: number;
    query?: string;
    format: "json" | "md";
    directory?: string;
  },
): Promise<ActionResult<ExportedFile & { format: "json" | "md"; packetCount: number }>> {
  const target = resolveTarget(backend, options.directory, "Could not export stats");
  if (!target.ok) return { ok: false, error: target.error };
  const selected = selectPackets(backend, {
    ...(options.query !== undefined ? { query: options.query } : {}),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
  });
  if (!selected.ok) return { ok: false, error: selected.error };
  const summaries: PacketSummary[] = selected.data.packets.map(
    ({ raw: _raw, data: _data, ...summary }) => summary,
  );
  const now = Date.now();
  const scopeLabel =
    options.sessionId !== undefined ? `session-${options.sessionId}` : "all-sessions";
  const stats = computeCaptureStats(summaries);
  const content =
    options.format === "json"
      ? `${JSON.stringify(stats, null, 2)}\n`
      : buildStatsReport(stats, { scopeLabel, generatedAt: now });
  const baseName = statsReportExportBaseName(scopeLabel, now);
  try {
    const written = await writeUniqueFile(
      target.target.directory,
      baseName,
      options.format,
      Buffer.from(content, "utf8"),
    );
    if (!written) {
      return fail(
        "export_failed",
        "Could not export stats",
        `Too many stats exports with this timestamp already exist in ${target.target.label}.`,
        "Try again in a second, choose another folder, or remove older exports.",
      );
    }
    return ok({
      format: options.format,
      ...written,
      directory: target.target.directory,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      packetCount: summaries.length,
    });
  } catch (error) {
    return fail(
      "export_failed",
      "Could not export stats",
      `Cheese could not write the stats file to ${target.target.label}.`,
      "Check that the folder is writable.",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Export saved filters as a `cheese-filters@1` manifest file. */
export async function exportFiltersFile(
  backend: AppService,
  options: { directory?: string } = {},
): Promise<ActionResult<ExportedFile & { filterCount: number }>> {
  const target = resolveTarget(backend, options.directory, "Could not export filters");
  if (!target.ok) return { ok: false, error: target.error };
  const snapshot = backend.getFilterFileSnapshot();
  const now = Date.now();
  const content = `${JSON.stringify(
    {
      format: FILTERS_EXPORT_FORMAT,
      exportedAt: new Date(now).toISOString(),
      filters: snapshot.filters.map(stripRuleForExport),
    },
    null,
    2,
  )}\n`;
  try {
    const written = await writeUniqueFile(
      target.target.directory,
      filtersExportBaseName(now),
      "json",
      Buffer.from(content, "utf8"),
    );
    if (!written) {
      return fail("export_failed", "Could not export filters", "Too many exports already exist.");
    }
    return ok({
      ...written,
      directory: target.target.directory,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      filterCount: snapshot.filters.length,
    });
  } catch (error) {
    return fail(
      "export_failed",
      "Could not export filters",
      "Cheese could not write the filters file.",
      "Check that the folder is writable.",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Export custom codecs as a `cheese-codecs@1` manifest file. */
export async function exportCodecsFile(
  backend: AppService,
  options: { directory?: string } = {},
): Promise<ActionResult<ExportedFile & { codecCount: number }>> {
  const target = resolveTarget(backend, options.directory, "Could not export codecs");
  if (!target.ok) return { ok: false, error: target.error };
  const codecs = backend.getCodecsCatalog().filter((codec) => codec.source === "custom");
  const now = Date.now();
  const content = `${JSON.stringify(
    {
      format: CODEC_MANIFEST_FORMAT,
      exportedAt: new Date(now).toISOString(),
      codecs: codecs.map(stripCodecForExport),
    },
    null,
    2,
  )}\n`;
  try {
    const written = await writeUniqueFile(
      target.target.directory,
      codecsExportBaseName(now),
      "json",
      Buffer.from(content, "utf8"),
    );
    if (!written) {
      return fail("export_failed", "Could not export codecs", "Too many exports already exist.");
    }
    return ok({
      ...written,
      directory: target.target.directory,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      codecCount: codecs.length,
    });
  } catch (error) {
    return fail(
      "export_failed",
      "Could not export codecs",
      "Cheese could not write the codecs file.",
      "Check that the folder is writable.",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function toPosixRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

async function createUniqueDirectory(parent: string, baseName: string): Promise<string> {
  await mkdir(parent, { recursive: true });
  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const dir = join(parent, attempt === 1 ? baseName : `${baseName}-${attempt}`);
    try {
      await mkdir(dir);
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
  }
  throw new Error("Too many exports with this timestamp already exist.");
}

/**
 * Export everything Cheese currently holds into a timestamped folder:
 * capture archive, per-session replays, full packet JSONL, stats, filters,
 * codecs, settings, redacted preferences/accounts, catalog, packet types, logs.
 */
export async function exportEverythingBundle(
  backend: AppService,
  options: { directory?: string; includeLogs?: boolean } = {},
): Promise<ActionResult<ExportEverythingResult>> {
  const target = resolveTarget(backend, options.directory, "Could not export everything");
  if (!target.ok) return { ok: false, error: target.error };

  const now = Date.now();
  const exportedAt = new Date(now).toISOString();
  let bundleDir: string;
  try {
    bundleDir = await createUniqueDirectory(
      target.target.directory,
      `cheese-everything-${exportFileTimestamp(now)}`,
    );
  } catch (error) {
    return fail(
      "export_failed",
      "Could not export everything",
      `Cheese could not create an export folder in ${target.target.label}.`,
      "Choose another folder or check that it is writable.",
      error instanceof Error ? error.message : String(error),
    );
  }

  const files: Array<{ path: string; bytes: number }> = [];
  const warnings: string[] = [];
  const addBuffer = async (relPath: string, data: Buffer): Promise<void> => {
    const fullPath = join(bundleDir, relPath);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, data);
    files.push({ path: relPath, bytes: data.length });
  };
  const addExisting = async (
    fullPath: string,
    knownBytes: number | undefined,
    relPath = toPosixRelative(bundleDir, fullPath),
  ): Promise<void> => {
    const bytes = knownBytes ?? (await stat(fullPath)).size;
    files.push({ path: relPath, bytes });
  };
  const addJson = (relPath: string, value: unknown): Promise<void> =>
    addBuffer(relPath, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"));

  try {
    const bootstrap = backend.getBootstrap();
    const storedPackets = backend.getAllStoredPackets();
    const stats = computeCaptureStats(bootstrap.packets);
    const mcprSessions = summarizeMcprSessions(bootstrap.packets);
    let replayCount = 0;
    let logFileCount = 0;

    const packetRecords = storedPackets.map((packet) =>
      packetRecord(packet, { includeDecoded: true, includeRawHex: true }),
    );
    await addBuffer(
      "packets.jsonl",
      Buffer.from(
        packetRecords.length > 0
          ? `${packetRecords.map((record) => JSON.stringify(record)).join("\n")}\n`
          : "",
        "utf8",
      ),
    );
    await addJson("stats.json", stats);
    await addBuffer(
      "stats.md",
      Buffer.from(
        buildStatsReport(stats, { scopeLabel: "All sessions", generatedAt: now }),
        "utf8",
      ),
    );
    await addJson("catalog.json", bootstrap.catalog);
    await addJson(
      "packet-types.json",
      Object.fromEntries(
        [...new Set(bootstrap.packets.map((packet) => packet.version))].sort().map((version) => {
          const types = backend.getPacketTypes(version);
          return [version, types.ok ? types.data.types : []];
        }),
      ),
    );

    const filterFile = backend.getFilterFileSnapshot();
    await addJson("filters.json", {
      format: FILTERS_EXPORT_FORMAT,
      exportedAt,
      filters: filterFile.filters.map(stripRuleForExport),
    });
    await addJson("filter-config.json", filterFile);

    const customCodecs = bootstrap.codecs.filter((codec) => codec.source === "custom");
    await addJson("codecs.json", {
      format: CODEC_MANIFEST_FORMAT,
      exportedAt,
      codecs: customCodecs.map(stripCodecForExport),
    });
    await addJson("scripts.json", {
      format: SCRIPTS_EXPORT_FORMAT,
      exportedAt,
      scripts: bootstrap.scripts.scripts,
    });

    await addJson("settings.json", bootstrap.settings);
    await addJson("preferences.json", {
      ...bootstrap.preferences,
      // Never write the live bearer token into a shareable export bundle.
      mcp: { ...bootstrap.preferences.mcp, authToken: "" },
    });
    await addJson(
      "accounts.json",
      bootstrap.accounts.map(({ authKey: _authKey, ...account }) => account),
    );

    if (bootstrap.packets.length > 0) {
      const capture = await backend.exportCapture({ format: "cheese", directory: bundleDir });
      if (capture.ok) {
        await addExisting(capture.data.path, capture.data.sizeBytes);
      } else {
        warnings.push(`Cheese capture export failed: ${capture.error.message}`);
      }

      const replaysDir = join(bundleDir, "replays");
      for (const session of mcprSessions) {
        if (session.recordablePackets <= 0) continue;
        const replay = await backend.exportCapture({
          format: "mcpr",
          sessionId: session.sessionId,
          directory: replaysDir,
        });
        if (replay.ok) {
          replayCount += 1;
          await addExisting(replay.data.path, replay.data.sizeBytes);
        } else {
          warnings.push(
            `Replay export failed for session ${session.sessionId}: ${replay.error.message}`,
          );
        }
      }
    }

    if (options.includeLogs !== false) {
      await backend.flushLogs();
      const logDirectory = backend.getLogStatus().resolvedDirectory;
      try {
        const entries = (await readdir(logDirectory, { withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .sort((left, right) => left.name.localeCompare(right.name));
        if (entries.length > 100) {
          warnings.push(`Log export capped at 100 files (${entries.length} files exist).`);
        }
        for (const entry of entries.slice(0, 100)) {
          const source = join(logDirectory, entry.name);
          const relPath = `logs/${entry.name}`;
          const dest = join(bundleDir, relPath);
          await mkdir(join(bundleDir, "logs"), { recursive: true });
          await copyFile(source, dest);
          logFileCount += 1;
          await addExisting(dest, undefined, relPath);
        }
      } catch {
        // Logging folder is absent when file logging has never been enabled.
      }
    }

    const manifest = {
      format: EVERYTHING_EXPORT_FORMAT,
      exportedAt,
      generator: CAPTURE_GENERATOR,
      packetCount: bootstrap.packets.length,
      sessionCount: stats.sessions.length,
      replayCount,
      logFileCount,
      redacted: ["preferences.json:mcp.authToken", "accounts.json:authKey"],
      files: [...files].sort((left, right) => left.path.localeCompare(right.path)),
      warnings,
    };
    const manifestBuffer = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    const manifestPath = join(bundleDir, "manifest.json");
    await writeFile(manifestPath, manifestBuffer);
    files.push({ path: "manifest.json", bytes: manifestBuffer.length });
    const sizeBytes = files.reduce((total, file) => total + file.bytes, 0);

    return ok({
      format: EVERYTHING_EXPORT_FORMAT,
      directory: bundleDir,
      manifestPath,
      packetCount: bootstrap.packets.length,
      sessionCount: stats.sessions.length,
      replayCount,
      logFileCount,
      files: [...files].sort((left, right) => left.path.localeCompare(right.path)),
      sizeBytes,
      warnings,
    });
  } catch (error) {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => undefined);
    return fail(
      "export_failed",
      "Could not export everything",
      "Cheese could not finish writing the complete export bundle.",
      "Check that the export folder is writable and has enough free space.",
      error instanceof Error ? error.message : String(error),
    );
  }
}
