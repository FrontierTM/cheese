import { existsSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type {
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";
import { DEFAULT_LOG_DIRECTORY, type LogFileFormat } from "@shared/settings/logging";

export interface PacketLogEvent {
  kind: "packet";
  timestamp: number;
  id: number;
  sessionId: number;
  direction: PacketDirection;
  state: ProtocolState;
  version: string;
  packetId: number;
  name: string;
  channel?: string;
  codec?: PacketCodecSummary;
  provenance: PacketProvenance;
  validity?: PacketValidity;
  diagnostic?: string;
  length: number;
  metadataOnly?: boolean;
  decoded?: unknown;
}

export interface SessionStartLogEvent {
  kind: "session_start";
  timestamp: number;
  sessionId: number;
  version: string;
  targetHost: string;
  targetPort: number;
}

export interface SessionEndLogEvent {
  kind: "session_end";
  timestamp: number;
  sessionId: number;
}

export interface ProxyLogEvent {
  kind: "proxy_start" | "proxy_stop";
  timestamp: number;
  version?: string;
  listenHost?: string;
  listenPort?: number;
  targetHost?: string;
  targetPort?: number;
}

export interface ErrorLogEvent {
  kind: "error";
  timestamp: number;
  code?: string;
  title: string;
  message: string;
  context?: string;
}

export type LogEvent =
  PacketLogEvent | SessionStartLogEvent | SessionEndLogEvent | ProxyLogEvent | ErrorLogEvent;

/**
 * Output sink for structured log events. The logger emits the same event to
 * every configured sink; future sinks (for example console output) only need
 * to implement this interface and be added to the logger's sink list.
 */
export interface LogSink {
  readonly name: string;

  write(event: LogEvent): void;

  flush(): Promise<void>;

  close(): Promise<void>;
}

export function resolveLogDirectory(dataDir: string, directory: string): string {
  const trimmed = directory.trim();
  if (!trimmed) return resolve(dataDir, DEFAULT_LOG_DIRECTORY);
  return isAbsolute(trimmed) ? resolve(trimmed) : resolve(dataDir, trimmed);
}

function isoTime(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function formatProvenance(provenance: PacketProvenance): string {
  if (provenance.kind === "relayed") return "relayed";
  return `${provenance.kind}:${provenance.reason}`;
}

function formatPacketText(event: PacketLogEvent): string {
  const parts = [
    `${isoTime(event.timestamp)} INFO packet`,
    `#${event.id}`,
    `session=${event.sessionId}`,
    `${event.state}/${event.direction}`,
    `Java ${event.version}`,
    `0x${event.packetId.toString(16).padStart(2, "0")}`,
    event.name,
    `len=${event.length}`,
    `origin=${formatProvenance(event.provenance)}`,
  ];
  if (event.channel) parts.push(`channel=${event.channel}`);
  if (event.codec) parts.push(`codec=${event.codec.id}:${event.codec.status}`);
  if (event.validity) parts.push(`validity=${event.validity}`);
  if (event.metadataOnly) parts.push("metadataOnly=true");
  if (event.diagnostic) parts.push(`diagnostic=${JSON.stringify(event.diagnostic)}`);
  if (event.decoded !== undefined) parts.push(`decoded=${JSON.stringify(event.decoded)}`);
  return parts.join(" ");
}

export function formatLogEvent(event: LogEvent, format: LogFileFormat): string {
  if (format === "jsonl") {
    const { timestamp, ...rest } = event;
    return JSON.stringify({ timestamp: isoTime(timestamp), ...rest });
  }
  const time = isoTime(event.timestamp);
  switch (event.kind) {
    case "packet":
      return formatPacketText(event);
    case "session_start":
      return [
        `${time} INFO session_start`,
        `#${event.sessionId}`,
        `Java ${event.version}`,
        `target=${event.targetHost}:${event.targetPort}`,
      ].join(" ");
    case "session_end":
      return `${time} INFO session_end #${event.sessionId}`;
    case "proxy_start":
    case "proxy_stop": {
      const parts = [`${time} INFO ${event.kind}`];
      if (event.listenHost !== undefined && event.listenPort !== undefined) {
        parts.push(`listen=${event.listenHost}:${event.listenPort}`);
      }
      if (event.targetHost !== undefined && event.targetPort !== undefined) {
        parts.push(`target=${event.targetHost}:${event.targetPort}`);
      }
      if (event.version) parts.push(`Java ${event.version}`);
      return parts.join(" ");
    }
    case "error": {
      const parts = [`${time} ERROR error`];
      if (event.code) parts.push(`code=${event.code}`);
      parts.push(`title=${JSON.stringify(event.title)}`);
      parts.push(`message=${JSON.stringify(event.message)}`);
      if (event.context) parts.push(`context=${JSON.stringify(event.context)}`);
      return parts.join(" ");
    }
  }
}

export class Logger {
  private sinks: LogSink[] = [];

  get hasSinks(): boolean {
    return this.sinks.length > 0;
  }

  /** Replace the active sinks (for example when logging settings change). */
  setSinks(sinks: readonly LogSink[]): void {
    this.sinks = [...sinks];
  }

  /**
   * Deliver a structured event to every configured sink. Sink failures must
   * never break capture or proxy handling, so each sink call is guarded.
   */
  emit(event: LogEvent): void {
    if (this.sinks.length === 0) return;
    for (const sink of this.sinks) {
      try {
        sink.write(event);
      } catch {
        // File/sink errors are reported by the sink itself; never throw into capture.
      }
    }
  }

  async flush(): Promise<void> {
    await Promise.allSettled(this.sinks.map((sink) => sink.flush()));
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.sinks.map((sink) => sink.close()));
  }
}

interface FileLogSinkOptions {
  directory: string;
  format: LogFileFormat;
  maxFileSizeMb: number;
  now?: () => number;
  onError?: (message: string) => void;
  flushIntervalMs?: number;
}

const DEFAULT_FLUSH_INTERVAL_MS = 100;
const IMMEDIATE_FLUSH_BYTES = 64 * 1024;

function fileTimestamp(timestamp: number): string {
  return new Date(timestamp).toISOString().replace(/[:.]/g, "-");
}

/**
 * Buffered append-only file sink. Entries are batched so packet capture never
 * performs synchronous disk I/O on the hot path; a new file is started when
 * the active file reaches the configured size threshold.
 */
export class FileLogSink implements LogSink {
  readonly name = "file";
  private readonly directory: string;
  private readonly format: LogFileFormat;
  private readonly basePath: string;
  private readonly extension: string;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly onError?: (message: string) => void;
  private readonly flushIntervalMs: number;
  private fileIndex = 1;
  private currentPath: string;
  private bytesWritten = 0;
  private pending: string[] = [];
  private pendingBytes = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(options: FileLogSinkOptions) {
    this.directory = options.directory;
    this.format = options.format;
    this.maxBytes = Math.max(1, Math.floor(options.maxFileSizeMb * 1024 * 1024));
    this.now = options.now ?? (() => Date.now());
    this.onError = options.onError;
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.extension = options.format === "jsonl" ? "jsonl" : "log";
    this.basePath = join(this.directory, `cheese-${fileTimestamp(this.now())}`);
    this.currentPath = this.nextAvailablePath(1);
  }

  get filePath(): string {
    return this.currentPath;
  }

  write(event: LogEvent): void {
    if (this.closed) return;
    const line = formatLogEvent(event, this.format);
    this.pending.push(line);
    this.pendingBytes += Buffer.byteLength(line, "utf8") + 1;
    if (this.pendingBytes >= IMMEDIATE_FLUSH_BYTES) {
      void this.flush();
      return;
    }
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.flushIntervalMs);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(() => this.flushPending());
    return this.chain;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.flush();
  }

  private nextAvailablePath(startIndex: number): string {
    let index = startIndex;
    while (true) {
      const candidate =
        index === 1
          ? `${this.basePath}.${this.extension}`
          : `${this.basePath}-${index}.${this.extension}`;
      if (!existsSync(candidate)) return candidate;
      index += 1;
    }
  }

  private rotate(): void {
    this.fileIndex += 1;
    this.currentPath = this.nextAvailablePath(this.fileIndex);
    this.bytesWritten = 0;
  }

  private async flushPending(): Promise<void> {
    if (this.pending.length === 0) return;
    const lines = this.pending;
    this.pending = [];
    this.pendingBytes = 0;
    try {
      await mkdir(this.directory, { recursive: true });
      let batch: string[] = [];
      let batchBytes = 0;
      const writeBatch = async (): Promise<void> => {
        if (batch.length === 0) return;
        const chunk = `${batch.join("\n")}\n`;
        const chunkBytes = Buffer.byteLength(chunk, "utf8");
        if (this.bytesWritten > 0 && this.bytesWritten + chunkBytes > this.maxBytes) {
          this.rotate();
        }
        await appendFile(this.currentPath, chunk, "utf8");
        this.bytesWritten += chunkBytes;
        batch = [];
        batchBytes = 0;
      };
      for (const line of lines) {
        const lineBytes = Buffer.byteLength(line, "utf8") + 1;
        const projectedBytes = this.bytesWritten + batchBytes + lineBytes;
        if (batch.length > 0 && projectedBytes > this.maxBytes) {
          await writeBatch();
        }
        batch.push(line);
        batchBytes += lineBytes;
      }
      await writeBatch();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.onError?.(message);
    }
  }
}
