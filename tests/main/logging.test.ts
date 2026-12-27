import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AppPreferences } from "@shared/contracts/models";
import {
  createDefaultLogSettings,
  DEFAULT_LOG_SETTINGS,
  readLogSettingsInput,
  sanitizeLogSettings,
  sanitizeLogStatus,
  validateLogSettings,
} from "@shared/settings/logging";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import {
  FileLogSink,
  formatLogEvent,
  type LogEvent,
  Logger,
  type LogSink,
} from "@/main/logging/logger";
import { PreferencesStore } from "@/main/storage/AppStorage";
import { makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

const { cleanups, openBackends } = registerTestResources();

function setupApp() {
  const root = makeTempDir("logging");
  cleanups.push(root);
  const dataDir = join(root, "data");
  const downloadsDir = join(root, "downloads");
  const outbound: OutboundMessage[] = [];
  const service = new AppService({
    dataDir,
    downloadsDir,
    emit: (message) => outbound.push(message),
    now: () => 1_700_000_000_000,
    configWatchIntervalMs: 0,
    joinServerFactory: () => ({
      join(_token, _profile, _serverId, _secret, _publicKey, callback) {
        callback(null);
      },
    }),
  });
  return { root, dataDir, downloadsDir, outbound, service };
}

function preferencesWithLogging(
  service: AppService,
  logging: Partial<AppPreferences["logging"]>,
): AppPreferences {
  const preferences = service.getPreferences();
  return {
    ...preferences,
    logging: { ...preferences.logging, ...logging },
  };
}

describe("shared logging preference helpers", () => {
  test("defaults are opt-in and strict input validation reports readable errors", () => {
    expect(createDefaultLogSettings()).toEqual(DEFAULT_LOG_SETTINGS);
    expect(DEFAULT_LOG_SETTINGS).toMatchObject({
      fileEnabled: false,
      directory: "",
      format: "text",
      includeDecoded: false,
      maxFileSizeMb: 16,
    });
    expect(validateLogSettings(createDefaultLogSettings())).toEqual({});

    expect(readLogSettingsInput(undefined)).toEqual({
      ok: false,
      message: "Logging settings are malformed.",
    });
    expect(readLogSettingsInput({ ...createDefaultLogSettings(), format: "csv" })).toEqual({
      ok: false,
      message: "Choose Text or JSON Lines for the log format.",
    });
    expect(readLogSettingsInput({ ...createDefaultLogSettings(), maxFileSizeMb: 0 })).toEqual({
      ok: false,
      message: "Keep the max log file size between 1 and 256 MB.",
    });
    expect(readLogSettingsInput({ ...createDefaultLogSettings(), directory: "bad\npath" })).toEqual(
      {
        ok: false,
        message: "Log folder must be a single-line path under 512 characters.",
      },
    );
    const parsed = readLogSettingsInput({
      fileEnabled: true,
      directory: "  custom-logs  ",
      format: "jsonl",
      includeDecoded: true,
      maxFileSizeMb: 32,
    });
    expect(parsed).toEqual({
      ok: true,
      settings: {
        fileEnabled: true,
        directory: "custom-logs",
        format: "jsonl",
        includeDecoded: true,
        maxFileSizeMb: 32,
      },
    });
  });

  test("sanitizes persisted settings and runtime status", () => {
    expect(
      sanitizeLogSettings({
        fileEnabled: "yes",
        directory: "  bad\npath  ",
        format: "xml",
        includeDecoded: 1,
        maxFileSizeMb: 999,
      }),
    ).toEqual(DEFAULT_LOG_SETTINGS);
    expect(sanitizeLogSettings(null)).toEqual(DEFAULT_LOG_SETTINGS);
    expect(sanitizeLogStatus({ resolvedDirectory: 5, filePath: "", lastError: 2 })).toEqual({
      resolvedDirectory: "",
      filePath: null,
      lastError: null,
    });
    expect(
      sanitizeLogStatus({
        resolvedDirectory: "C:\\logs",
        filePath: "C:\\logs\\cheese.log",
        lastError: "disk full",
      }),
    ).toEqual({
      resolvedDirectory: "C:\\logs",
      filePath: "C:\\logs\\cheese.log",
      lastError: "disk full",
    });
  });

  test("defaults an invalid transfer preference without discarding valid logging settings", () => {
    const root = makeTempDir("pref-load");
    cleanups.push(root);
    writeFileSync(
      join(root, "preferences.json"),
      JSON.stringify({
        transferRedirects: "bogus",
        chatSigning: "off",
        logging: {
          fileEnabled: true,
          directory: "custom-logs",
          format: "jsonl",
          includeDecoded: true,
          maxFileSizeMb: 32,
        },
      }),
    );
    const store = new PreferencesStore(root);
    const loaded = store.get();
    expect(loaded.mcp.authToken).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect({ ...loaded, mcp: { ...loaded.mcp, authToken: "" } }).toEqual({
      transferRedirects: "ask",
      chatSigning: "off",
      logging: {
        fileEnabled: true,
        directory: "custom-logs",
        format: "jsonl",
        includeDecoded: true,
        maxFileSizeMb: 32,
      },
      ui: { scale: 1, monitorListWidth: null },
      mcp: { enabled: false, port: 3847, authToken: "" },
    });
  });
});

describe("logging sinks", () => {
  test("delivers events to every sink and formats text and JSON Lines", async () => {
    const received: LogEvent[] = [];
    const recordingSink: LogSink = {
      name: "recording",
      write(event) {
        received.push(event);
      },
      async flush() {},
      async close() {},
    };
    const directory = join(makeTempDir("log-sink"), "logs");
    cleanups.push(join(directory, ".."));
    const fileSink = new FileLogSink({
      directory,
      format: "jsonl",
      maxFileSizeMb: 1,
      now: () => 1_700_000_000_000,
    });
    const logger = new Logger();
    logger.setSinks([recordingSink, fileSink]);
    expect(logger.hasSinks).toBe(true);
    const event: LogEvent = {
      kind: "packet",
      timestamp: 1_700_000_000_000,
      id: 7,
      sessionId: 2,
      direction: "incoming",
      state: "play",
      version: "1.20.4",
      packetId: 0x24,
      name: "keep_alive",
      provenance: { kind: "relayed" },
      length: 9,
    };
    logger.emit(event);
    logger.emit({
      kind: "error",
      timestamp: 1_700_000_000_000,
      code: "example",
      title: "Example error",
      message: "Something happened",
    });
    await logger.flush();
    await logger.close();
    expect(received).toHaveLength(2);
    expect(fileSink.filePath.endsWith(".jsonl")).toBe(true);
    const lines = readFileSync(fileSink.filePath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(first).toMatchObject({
      timestamp: "2023-11-14T22:13:20.000Z",
      kind: "packet",
      id: 7,
      sessionId: 2,
      name: "keep_alive",
    });
    const second = JSON.parse(lines[1]!) as Record<string, unknown>;
    expect(second).toMatchObject({ kind: "error", code: "example" });

    const text = formatLogEvent(event, "text");
    expect(text).toContain("INFO packet");
    expect(text).toContain("session=2 play/incoming");
    expect(text).toContain("0x24 keep_alive len=9 origin=relayed");
  });

  test("rotates files after the configured size threshold", async () => {
    const root = makeTempDir("log-rotate");
    cleanups.push(root);
    const directory = join(root, "logs");
    const sink = new FileLogSink({
      directory,
      format: "text",
      maxFileSizeMb: 0.0005,
      now: () => 1_700_000_000_000,
    });
    const firstPath = sink.filePath;
    const big = "x".repeat(400);
    for (let index = 0; index < 6; index += 1) {
      sink.write({
        kind: "packet",
        timestamp: 1_700_000_000_000 + index,
        id: index,
        sessionId: 1,
        direction: "outgoing",
        state: "play",
        version: "1.20.4",
        packetId: 1,
        name: `packet_${big}`,
        provenance: { kind: "relayed" },
        length: 400,
      });
    }
    await sink.close();
    expect(existsSync(firstPath)).toBe(true);
    const files = [
      firstPath,
      firstPath.replace(/\.log$/, "-2.log"),
      firstPath.replace(/\.log$/, "-3.log"),
    ].filter((path) => existsSync(path));
    expect(files.length).toBeGreaterThanOrEqual(2);
  });
});

describe("AppService preferences and packet logging", () => {
  test("defaults file logging off, validates preferences, and persists logging settings", async () => {
    const { service, dataDir } = setupApp();
    const bootstrap = service.getBootstrap();
    expect(bootstrap.preferences.logging).toEqual(createDefaultLogSettings());
    expect(bootstrap.logStatus.filePath).toBeNull();
    expect(bootstrap.logStatus.resolvedDirectory.replace(/\\/g, "/").endsWith("/data/logs")).toBe(
      true,
    );
    expect(existsSync(bootstrap.logStatus.resolvedDirectory)).toBe(false);

    const invalid = await service.updatePreferences({ nope: true });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_preferences");
    const invalidLogging = await service.updatePreferences({
      ...service.getPreferences(),
      logging: { ...createDefaultLogSettings(), maxFileSizeMb: 0 },
    });
    expect(invalidLogging.ok).toBe(false);
    if (!invalidLogging.ok) expect(invalidLogging.error.code).toBe("invalid_preferences");

    const directory = join(dataDir, "..", "custom-logs");
    const updated = await service.updatePreferences(
      preferencesWithLogging(service, {
        fileEnabled: true,
        directory,
        format: "jsonl",
        includeDecoded: true,
        maxFileSizeMb: 32,
      }),
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.data.preferences.logging).toEqual({
      fileEnabled: true,
      directory,
      format: "jsonl",
      includeDecoded: true,
      maxFileSizeMb: 32,
    });
    expect(updated.data.logStatus.filePath?.endsWith(".jsonl")).toBe(true);
    expect(updated.data.logStatus.resolvedDirectory).toBe(resolve(directory));
    expect(existsSync(directory)).toBe(false);

    const disabled = await service.updatePreferences(
      preferencesWithLogging(service, { fileEnabled: false }),
    );
    expect(disabled.ok).toBe(true);
    if (disabled.ok) {
      expect(disabled.data.logStatus.filePath).toBeNull();
      expect(existsSync(directory)).toBe(false);
    }

    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
      configWatchIntervalMs: 0,
    });
    expect(reloaded.getPreferences().logging).toMatchObject({
      fileEnabled: false,
      directory,
      format: "jsonl",
      includeDecoded: true,
      maxFileSizeMb: 32,
    });
    expect(reloaded.getBootstrap().preferences.chatSigning).toBe("auto");
  });

  test("writes structured packet logs only when enabled and honors format/detail options", async () => {
    const { service, dataDir } = setupApp();
    const logDirectory = join(dataDir, "..", "logs");
    expect(service.addOfflineAccount("Tester").ok).toBe(true);

    // Defaults keep file saving off: no file path and no log directory yet.
    expect(service.getBootstrap().logStatus.filePath).toBeNull();
    expect(existsSync(service.getBootstrap().logStatus.resolvedDirectory)).toBe(false);
    expect(existsSync(logDirectory)).toBe(false);

    // Enable text logging (default detail: no decoded JSON) before starting.
    const enabledText = await service.updatePreferences(
      preferencesWithLogging(service, { fileEnabled: true, directory: logDirectory }),
    );
    expect(enabledText.ok).toBe(true);
    if (!enabledText.ok) return;
    const textFile = enabledText.data.logStatus.filePath;
    expect(textFile).not.toBeNull();
    if (!textFile) return;

    const { client, serverClient } = await startBackendProxy({ service, openBackends });
    const remote = serverClient as unknown as { write(name: string, data: unknown): void };

    remote.write("keep_alive", { keepAliveId: 4321n });
    await waitUntil(
      () => service.getBootstrap().packets.some((packet) => packet.name === "keep_alive"),
      6000,
      "keep_alive capture",
    );
    await service.flushLogs();
    const text = readFileSync(textFile, "utf8");
    expect(text).toContain("INFO proxy_start");
    expect(text).toContain("INFO session_start");
    expect(text).toContain("INFO packet");
    expect(text).toContain("keep_alive");
    expect(text).toContain("play/incoming");
    expect(text).toContain("origin=relayed");
    expect(text).not.toContain("keepAliveId");

    // Switch to JSON Lines format with decoded JSON and metadata capture policy.
    const enabledJson = await service.updatePreferences(
      preferencesWithLogging(service, {
        fileEnabled: true,
        directory: logDirectory,
        format: "jsonl",
        includeDecoded: true,
      }),
    );
    expect(enabledJson.ok).toBe(true);
    if (!enabledJson.ok) return;
    const jsonFile = enabledJson.data.logStatus.filePath;
    expect(jsonFile).not.toBeNull();
    if (!jsonFile) return;

    // Full detail logs include decoded fields.
    remote.write("keep_alive", { keepAliveId: 5555n });
    await waitUntil(
      () =>
        service.getBootstrap().packets.filter((packet) => packet.name === "keep_alive").length >= 2,
      6000,
      "second keep_alive capture",
    );
    await service.flushLogs();
    const lines = readFileSync(jsonFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const decodedPacket = [...lines]
      .reverse()
      .find((entry) => entry.kind === "packet" && entry.name === "keep_alive");
    expect(decodedPacket).toBeDefined();
    expect(decodedPacket?.decoded).toBeObject();
    expect(JSON.stringify(decodedPacket?.decoded)).toContain("5555");

    // Metadata-only detail logs a summary with metadataOnly and no decoded JSON.
    const metadataLevels = {
      ...service.getBootstrap().detailLevels,
      play: { incoming: "metadata" as const, outgoing: "full" as const },
    };
    expect(service.setCaptureDetailLevels(metadataLevels).ok).toBe(true);
    remote.write("keep_alive", { keepAliveId: 9999n });
    await waitUntil(
      () =>
        service
          .getBootstrap()
          .packets.some((packet) => packet.name === "keep_alive" && packet.metadataOnly),
      6000,
      "metadata keep_alive capture",
    );
    await service.flushLogs();
    const metadataLines = readFileSync(jsonFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const metadataPacket = [...metadataLines]
      .reverse()
      .find((entry) => entry.kind === "packet" && entry.name === "keep_alive");
    expect(metadataPacket?.metadataOnly).toBe(true);
    expect(metadataPacket?.decoded).toBeUndefined();
    expect(JSON.stringify(metadataPacket)).not.toContain("9999");

    // Transfer preference updates still work alongside logging and preserve settings.
    const transfer = await service.updatePreferences({
      ...service.getPreferences(),
      transferRedirects: "deny",
    });
    expect(transfer.ok).toBe(true);
    if (transfer.ok) {
      expect(transfer.data.preferences.transferRedirects).toBe("deny");
      expect(transfer.data.preferences.logging.fileEnabled).toBe(true);
    }

    client.end();
    const stopped = await service.stopListening();
    expect(stopped.ok).toBe(true);
    await service.flushLogs();
    const finalLines = readFileSync(jsonFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(finalLines.some((entry) => entry.kind === "proxy_stop")).toBe(true);
    expect(finalLines.some((entry) => entry.kind === "session_end")).toBe(true);
    await service.dispose();
  });
});
