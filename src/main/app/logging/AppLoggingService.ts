import type { CaptureDetailLevel, PacketSummary } from "@shared/contracts/models";
import type { LogSettings, LogStatus } from "@shared/settings/logging";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";
import { FileLogSink, Logger, type LogSink, resolveLogDirectory } from "@/main/logging/logger";
import type { SessionStartInfo } from "@/main/proxy/ProxyServer";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";

function logSinkSettingsChanged(previous: LogSettings, next: LogSettings): boolean {
  return (
    previous.fileEnabled !== next.fileEnabled ||
    previous.directory !== next.directory ||
    previous.format !== next.format ||
    previous.maxFileSizeMb !== next.maxFileSizeMb
  );
}

export interface AppLoggingServiceOptions {
  dataDir: string;
  now: () => number;
  initialLogging: LogSettings;
  onLogError: (message: string, timestamp: number) => void;
}

/** Owns structured logging sinks, log-error deduplication, and log status reporting. */
export class AppLoggingService {
  readonly logger = new Logger();
  private fileSink: FileLogSink | null = null;
  private lastError: string | null = null;
  private currentLogging: LogSettings;

  constructor(private readonly options: AppLoggingServiceOptions) {
    this.currentLogging = options.initialLogging;
    this.installLogSinks(options.initialLogging);
  }

  getStatus(): LogStatus {
    return {
      resolvedDirectory: resolveLogDirectory(this.options.dataDir, this.currentLogging.directory),
      filePath: this.fileSink?.filePath ?? null,
      lastError: this.lastError,
    };
  }

  private installLogSinks(logging: LogSettings): void {
    const sinks: LogSink[] = [];
    let fileSink: FileLogSink | null = null;
    if (logging.fileEnabled) {
      fileSink = new FileLogSink({
        directory: resolveLogDirectory(this.options.dataDir, logging.directory),
        format: logging.format,
        maxFileSizeMb: logging.maxFileSizeMb,
        now: this.options.now,
        onError: (message) => this.handleLogError(message),
      });
      sinks.push(fileSink);
    }
    // Future sinks (for example a ConsoleLogSink) can be appended to this list;
    // every sink receives the same structured LogEvent stream.
    this.fileSink = fileSink;
    this.logger.setSinks(sinks);
  }

  private handleLogError(message: string): void {
    const normalized = message.trim() || "Log file could not be written.";
    if (this.lastError === normalized) return;
    this.lastError = normalized;
    this.options.onLogError(normalized, this.options.now());
  }

  async applyLogSettings(previous: LogSettings, next: LogSettings): Promise<void> {
    if (!logSinkSettingsChanged(previous, next)) return;
    const previousSink = this.fileSink;
    this.currentLogging = next;
    this.installLogSinks(next);
    this.lastError = null;
    if (previousSink) await previousSink.close();
  }

  async flush(): Promise<void> {
    await this.logger.flush();
  }

  async close(): Promise<void> {
    await this.logger.close();
  }

  logErrorEvent(code: string, title: string, message: string, context?: string): void {
    this.logger.emit({
      kind: "error",
      timestamp: this.options.now(),
      code,
      title,
      message,
      ...(context ? { context } : {}),
    });
  }

  logSessionStarted(session: SessionStartInfo, startedAt: number): void {
    this.logger.emit({
      kind: "session_start",
      timestamp: startedAt,
      ...session,
    });
  }

  logSessionEnded(sessionId: number, endedAt: number): void {
    this.logger.emit({ kind: "session_end", timestamp: endedAt, sessionId });
  }

  logCapturedPacket(
    record: CaptureRecordInput,
    summary: PacketSummary,
    detailLevel: CaptureDetailLevel,
    includeDecodedPreference: boolean,
  ): void {
    if (!this.logger.hasSinks) return;
    const includeDecoded = includeDecodedPreference && detailLevel === "full";
    this.logger.emit({
      kind: "packet",
      timestamp: record.timestamp,
      id: summary.id,
      sessionId: record.sessionId,
      direction: record.direction,
      state: record.state,
      version: record.version,
      packetId: record.packetId,
      name: summary.name,
      ...(summary.channel ? { channel: summary.channel } : {}),
      ...(summary.codec ? { codec: summary.codec } : {}),
      provenance: summary.provenance,
      ...(summary.validity ? { validity: summary.validity } : {}),
      ...(summary.diagnostic ? { diagnostic: summary.diagnostic } : {}),
      length: summary.length,
      ...(summary.metadataOnly ? { metadataOnly: true } : {}),
      ...(includeDecoded ? { decoded: toJsonSafe(record.data) } : {}),
    });
  }
}
