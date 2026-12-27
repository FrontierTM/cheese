import type { PacketSummary } from "@shared/contracts/models";

/* ------------------------------------------------------------------ */
/* Traffic timeline (mirrored IO-style buckets)                         */
/* ------------------------------------------------------------------ */

export const TIMELINE_AUTO_MAX_BUCKETS = 48;
export const TIMELINE_MAX_CHOICE_BUCKETS = 160;
const TIMELINE_MAX_EXPLICIT_BUCKETS = 2000;

const TIMELINE_BUCKET_STEPS = [
  50, 100, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000,
  900_000, 1_800_000, 3_600_000,
] as const;

const TIMELINE_BUCKET_CHOICE_CANDIDATES = [
  100, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 300_000, 600_000, 1_800_000,
] as const;

export interface TimelineBucket {
  index: number;
  /** Inclusive bucket start (epoch ms, aligned to the bucket width). */
  start: number;
  /** Exclusive bucket end. */
  end: number;
  incomingBytes: number;
  outgoingBytes: number;
  incomingPackets: number;
  outgoingPackets: number;
}

export interface TimelineModel {
  bucketMs: number;
  autoBucketMs: number;
  /** Aligned start of the first bucket. */
  start: number;
  buckets: TimelineBucket[];
  maxIncomingBytes: number;
  maxOutgoingBytes: number;
  maxIncomingPackets: number;
  maxOutgoingPackets: number;
}

export interface TimelineOptions {
  /** Explicit bucket width, or `"auto"` / omitted for the automatic width. */
  bucketMs?: number | "auto";
  /** Bucket budget used when choosing the automatic width. Defaults to 48. */
  maxBuckets?: number;
}

export interface TimelineBucketChoices {
  autoBucketMs: number;
  /** Explicit widths that stay within the choice bucket budget. */
  choices: number[];
}

function packetTimeSpan(packets: readonly PacketSummary[]): { first: number; last: number } | null {
  let first: number | null = null;
  let last: number | null = null;
  for (const packet of packets) {
    if (first === null || packet.timestamp < first) first = packet.timestamp;
    if (last === null || packet.timestamp > last) last = packet.timestamp;
  }
  return first !== null && last !== null ? { first, last } : null;
}

/** Number of clock-aligned buckets needed to cover `firstTimestamp` to `lastTimestamp`. */
export function timelineBucketCount(
  firstTimestamp: number,
  lastTimestamp: number,
  bucketMs: number,
): number {
  if (!Number.isFinite(bucketMs) || bucketMs <= 0) return 0;
  const first = Math.floor(firstTimestamp / bucketMs);
  const last = Math.floor(lastTimestamp / bucketMs);
  return Math.max(1, last - first + 1);
}

function chooseAutoBucketMs(first: number, last: number, maxBuckets: number): number {
  const limit = Math.max(1, Math.floor(maxBuckets));
  for (const step of TIMELINE_BUCKET_STEPS) {
    if (timelineBucketCount(first, last, step) <= limit) return step;
  }
  let bucketMs = TIMELINE_BUCKET_STEPS[TIMELINE_BUCKET_STEPS.length - 1] ?? 3_600_000;
  while (timelineBucketCount(first, last, bucketMs) > limit) bucketMs *= 2;
  return bucketMs;
}

/**
 * Automatic bucket width plus explicit widths that produce a readable number
 * of buckets for the capture span.
 */
export function timelineBucketChoices(
  packets: readonly PacketSummary[],
  options: { maxBuckets?: number; maxChoiceBuckets?: number } = {},
): TimelineBucketChoices {
  const span = packetTimeSpan(packets);
  if (!span) return { autoBucketMs: 1000, choices: [] };
  const autoBucketMs = chooseAutoBucketMs(
    span.first,
    span.last,
    options.maxBuckets ?? TIMELINE_AUTO_MAX_BUCKETS,
  );
  const maxChoice = options.maxChoiceBuckets ?? TIMELINE_MAX_CHOICE_BUCKETS;
  const choices = TIMELINE_BUCKET_CHOICE_CANDIDATES.filter((candidate) => {
    if (candidate === autoBucketMs) return false;
    const count = timelineBucketCount(span.first, span.last, candidate);
    return count >= 2 && count <= maxChoice;
  });
  return { autoBucketMs, choices };
}

/**
 * Bucket packets into clock-aligned time slices. Explicit widths that would
 * create more than 2,000 buckets fall back to the automatic width.
 */
export function buildTimeline(
  packets: readonly PacketSummary[],
  options: TimelineOptions = {},
): TimelineModel {
  const maxBuckets = options.maxBuckets ?? TIMELINE_AUTO_MAX_BUCKETS;
  const span = packetTimeSpan(packets);
  if (!span) {
    return {
      bucketMs: 1000,
      autoBucketMs: 1000,
      start: 0,
      buckets: [],
      maxIncomingBytes: 0,
      maxOutgoingBytes: 0,
      maxIncomingPackets: 0,
      maxOutgoingPackets: 0,
    };
  }

  const autoBucketMs = chooseAutoBucketMs(span.first, span.last, maxBuckets);
  let bucketMs = autoBucketMs;
  if (
    typeof options.bucketMs === "number" &&
    Number.isFinite(options.bucketMs) &&
    options.bucketMs > 0
  ) {
    const requested = Math.max(1, Math.round(options.bucketMs));
    if (timelineBucketCount(span.first, span.last, requested) <= TIMELINE_MAX_EXPLICIT_BUCKETS) {
      bucketMs = requested;
    }
  }

  const count = timelineBucketCount(span.first, span.last, bucketMs);
  const start = Math.floor(span.first / bucketMs) * bucketMs;
  const buckets: TimelineBucket[] = Array.from({ length: count }, (_, index) => ({
    index,
    start: start + index * bucketMs,
    end: start + (index + 1) * bucketMs,
    incomingBytes: 0,
    outgoingBytes: 0,
    incomingPackets: 0,
    outgoingPackets: 0,
  }));

  let maxIncomingBytes = 0;
  let maxOutgoingBytes = 0;
  let maxIncomingPackets = 0;
  let maxOutgoingPackets = 0;

  for (const packet of packets) {
    const index = Math.min(
      count - 1,
      Math.max(0, Math.floor((packet.timestamp - start) / bucketMs)),
    );
    const bucket = buckets[index]!;
    if (packet.direction === "incoming") {
      bucket.incomingBytes += packet.length;
      bucket.incomingPackets += 1;
      if (bucket.incomingBytes > maxIncomingBytes) maxIncomingBytes = bucket.incomingBytes;
      if (bucket.incomingPackets > maxIncomingPackets) maxIncomingPackets = bucket.incomingPackets;
    } else {
      bucket.outgoingBytes += packet.length;
      bucket.outgoingPackets += 1;
      if (bucket.outgoingBytes > maxOutgoingBytes) maxOutgoingBytes = bucket.outgoingBytes;
      if (bucket.outgoingPackets > maxOutgoingPackets) {
        maxOutgoingPackets = bucket.outgoingPackets;
      }
    }
  }

  return {
    bucketMs,
    autoBucketMs,
    start,
    buckets,
    maxIncomingBytes,
    maxOutgoingBytes,
    maxIncomingPackets,
    maxOutgoingPackets,
  };
}
