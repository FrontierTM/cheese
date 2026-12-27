import type { ActionResult, PacketRowPreview } from "@shared/contracts/models";

const DEFAULT_BATCH_SIZE = 128;
const DEFAULT_BATCH_DELAY_MS = 24;

export interface PacketPreviewQueueState {
  packets: readonly { id: number }[];
  packetPreviews: Readonly<Record<number, string>>;
}

export interface PacketPreviewQueueOptions {
  getState: () => PacketPreviewQueueState;
  fetchPreviews: (ids: number[]) => Promise<ActionResult<{ previews: PacketRowPreview[] }>>;
  applyPreviews: (previews: readonly PacketRowPreview[]) => void;
  batchSize?: number;
  batchDelayMs?: number;
}

/**
 * Batches lazy row-preview requests by packet id while visible list rows
 * change. Responses are applied only for still-present packets and only when
 * the request has not been superseded by a removal, reset, or newer request.
 */
export class PacketPreviewQueue {
  private readonly batchSize: number;
  private readonly batchDelayMs: number;
  private sequence = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Set<number>();
  private readonly inFlight = new Set<number>();
  private readonly versions = new Map<number, number>();

  constructor(private readonly options: PacketPreviewQueueOptions) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
  }

  /** Queue previews for uncached packet ids, skipping invalid or already pending ids. */
  request(ids: readonly number[]): void {
    const { packetPreviews } = this.options.getState();
    let added = false;
    for (const id of ids) {
      if (!Number.isFinite(id)) continue;
      if (Object.hasOwn(packetPreviews, id)) continue;
      if (this.pending.has(id) || this.inFlight.has(id)) continue;
      this.pending.add(id);
      added = true;
    }
    if (added) this.schedule();
  }

  /** Drop queued/in-flight previews for removed packets and ignore stale responses. */
  forget(ids: Iterable<number>): void {
    for (const id of ids) {
      this.pending.delete(id);
      if (this.inFlight.has(id)) {
        this.inFlight.delete(id);
        this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
      } else {
        this.versions.delete(id);
      }
    }
  }

  /** Discard all queued and in-flight requests (capture clear/replace/reset). */
  reset(): void {
    this.sequence += 1;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending.clear();
    this.inFlight.clear();
    this.versions.clear();
  }

  /** Immediately drain the next batch (also used by tests). */
  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.drain();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain();
    }, this.batchDelayMs);
  }

  private async drain(): Promise<void> {
    const sequence = this.sequence;
    const ids: number[] = [];
    for (const id of this.pending) {
      if (this.inFlight.has(id)) {
        this.pending.delete(id);
        continue;
      }
      ids.push(id);
      if (ids.length >= this.batchSize) break;
    }
    if (ids.length === 0) return;

    const versions = new Map<number, number>();
    for (const id of ids) {
      this.pending.delete(id);
      this.inFlight.add(id);
      versions.set(id, this.versions.get(id) ?? 0);
    }

    let result: ActionResult<{ previews: PacketRowPreview[] }> | null = null;
    try {
      result = await this.options.fetchPreviews(ids);
    } catch {
      // Treat a rejected transport as a failed batch so its ids can be retried.
    }

    if (
      sequence === this.sequence &&
      result !== null &&
      result.ok &&
      result.data.previews.length > 0
    ) {
      const state = this.options.getState();
      const existingIds = new Set(state.packets.map((packet) => packet.id));
      const previews = result.data.previews.filter(
        (preview) =>
          existingIds.has(preview.id) &&
          this.inFlight.has(preview.id) &&
          versions.get(preview.id) === (this.versions.get(preview.id) ?? 0) &&
          state.packetPreviews[preview.id] !== preview.dataPreview,
      );
      if (previews.length > 0) this.options.applyPreviews(previews);
    }

    for (const id of ids) {
      if (versions.get(id) === (this.versions.get(id) ?? 0)) {
        this.inFlight.delete(id);
        this.versions.delete(id);
      } else if (!this.inFlight.has(id)) {
        this.versions.delete(id);
      }
    }
    if (sequence !== this.sequence) return;
    if (this.pending.size > 0) this.schedule();
  }
}
