import type { Account } from "@shared/contracts/models";
import { formatBytes, formatPacketId } from "@shared/text/format";

export { formatBytes, formatPacketId };

const COUNT_FORMATTER = new Intl.NumberFormat("en-US");
const DATE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Whole numbers with thousands separators, e.g. `12,480`. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return COUNT_FORMATTER.format(Math.round(value));
}

/**
 * Format a 0–1 share as a percentage string with two decimals. Totals show
 * `100%`, tiny non-zero shares show `<0.01%`, and values that would round up
 * to `100.00%` while still below the total show `>99.99%`.
 */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return "0%";
  if (share >= 1) return "100%";
  if (share < 0.0001) return "<0.01%";
  const text = (share * 100).toFixed(2);
  return text === "100.00" ? ">99.99%" : `${text}%`;
}

/** Format `part / total` as a percentage string; see {@link formatShare}. */
export function formatPercent(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || part <= 0 || total <= 0) return "0%";
  return formatShare(part / total);
}

/** Data rate for throughput readouts, e.g. `58.1 KB/s`. */
export function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return "—";
  if (bytesPerSecond === 0) return "0 B/s";
  if (bytesPerSecond < 0.5) return "<1 B/s";
  if (bytesPerSecond < 1024) return `${Math.round(bytesPerSecond)} B/s`;
  if (bytesPerSecond < 1024 * 1024) {
    const kb = bytesPerSecond / 1024;
    return `${kb.toFixed(kb < 100 ? 1 : 0)} KB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
}

/** Packet rate for per-type columns, e.g. `4.2/s`, `1,284/s`. */
export function formatPacketRate(packetsPerSecond: number): string {
  if (!Number.isFinite(packetsPerSecond) || packetsPerSecond < 0) return "—";
  if (packetsPerSecond === 0) return "0/s";
  if (packetsPerSecond < 0.1) return `${packetsPerSecond.toFixed(2)}/s`;
  if (packetsPerSecond < 100) return `${packetsPerSecond.toFixed(1)}/s`;
  return `${formatCount(packetsPerSecond)}/s`;
}

/** Human duration for capture windows and session spans. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const roundedSeconds = Math.round(ms / 100) / 10;
  if (roundedSeconds < 60) return `${roundedSeconds.toFixed(1)} s`;
  const wholeSeconds = Math.round(roundedSeconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

/** Exact timeline bucket widths: `250 ms`, `1 s`, `5 min`, `2 h`. */
export function formatBucketWidth(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const trim = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  if (ms < 60_000) return `${trim(ms / 1000)} s`;
  if (ms < 3_600_000) return `${trim(ms / 60_000)} min`;
  return `${trim(ms / 3_600_000)} h`;
}

/** Local wall-clock time with milliseconds, `HH:MM:SS.mmm`. */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "--:--:--.---";
  const pad = (value: number, length = 2) => value.toString().padStart(length, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return DATE_TIME_FORMATTER.format(date);
}

/** Compact live-updating age for recent activity timestamps. */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < 1000) return "just now";
  if (elapsed < 60_000) return `${Math.floor(elapsed / 1000)}s ago`;
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return formatDateTime(timestamp);
}

export function formatEndpoint(host: string, port: number): string {
  const safeHost = host.trim() || "—";
  const bracketed =
    safeHost.includes(":") && !safeHost.startsWith("[") ? `[${safeHost}]` : safeHost;
  return Number.isFinite(port) && port > 0 ? `${bracketed}:${port}` : bracketed;
}

/** Empty or non-numeric input becomes NaN so shared validation can flag it. */
export function parsePortInput(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return Number.NaN;
  return Number(trimmed);
}

export function portInputValue(port: number): string {
  return Number.isFinite(port) ? String(port) : "";
}

export function shortUuid(uuid: string): string {
  const trimmed = uuid.trim();
  return trimmed.length > 9 ? `${trimmed.slice(0, 8)}…` : trimmed;
}

export function accountDisplayName(account: Pick<Account, "mode" | "username">): string {
  return account.mode === "microsoft"
    ? `Microsoft account (${account.username})`
    : account.username;
}

export function modeLabel(mode: Account["mode"]): string {
  return mode === "microsoft" ? "Microsoft" : "Offline";
}

/** Offline accounts are keyed by username; Microsoft accounts by UUID. */
export function avatarUrl(
  mode: Account["mode"],
  username: string,
  uuid?: string,
  size = 40,
): string {
  const identifier = mode === "microsoft" && uuid?.trim() ? uuid.trim() : username.trim();
  return `https://mc-heads.net/avatar/${encodeURIComponent(identifier)}/${size}`;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
