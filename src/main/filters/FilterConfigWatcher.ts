import type { FilterFileSnapshot } from "@shared/contracts/models";
import { sanitizeFilterFileState, validateFilterFileShape } from "@shared/filters/filterConfig";

export interface FilterConfigWatcherOptions {
  readRawText: () => string | null;
  allowedVersions: readonly string[];
  /** Poll interval in milliseconds; 0 disables polling. */
  intervalMs?: number;
  onReload: (next: FilterFileSnapshot) => void;
  onReloadError: (message: string) => void;
}

/**
 * Polls `filters.json` for external edits, reports malformed changes once per
 * distinct error message, and hands sanitized snapshots to the filter service.
 */
export class FilterConfigWatcher {
  private readonly intervalMs: number;
  private timer?: ReturnType<typeof setInterval>;
  private baseline: string | null = null;
  private lastError: string | null = null;

  constructor(private readonly options: FilterConfigWatcherOptions) {
    this.intervalMs = options.intervalMs ?? 1000;
  }

  start(): void {
    if (this.intervalMs <= 0 || this.timer) return;
    this.syncBaseline();
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Record the app's own write so it does not trigger a reload notification. */
  syncBaseline(): void {
    this.baseline = this.options.readRawText();
  }

  /** Check the file once; public so tests can drive polling deterministically. */
  poll(): void {
    const text = this.options.readRawText();
    if (text === null || text === this.baseline) return;
    this.baseline = text;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      this.reportError(
        `filters.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }

    const shapeError = validateFilterFileShape(parsed);
    if (shapeError) {
      this.reportError(shapeError);
      return;
    }

    this.lastError = null;
    this.options.onReload(sanitizeFilterFileState(parsed, this.options.allowedVersions));
  }

  private reportError(message: string): void {
    if (this.lastError === message) return;
    this.lastError = message;
    this.options.onReloadError(message);
  }
}
