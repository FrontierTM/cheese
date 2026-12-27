export interface SizeBucketDefinition {
  id: string;
  label: string;
  shortLabel: string;
  minBytes: number;
  maxBytes: number;
}

export const SIZE_BUCKETS: readonly SizeBucketDefinition[] = [
  { id: "lt64", label: "< 64 B", shortLabel: "<64 B", minBytes: 0, maxBytes: 64 },
  { id: "64-256", label: "64–255 B", shortLabel: "64–255", minBytes: 64, maxBytes: 256 },
  { id: "256-1024", label: "256 B–1 KB", shortLabel: "256–1K", minBytes: 256, maxBytes: 1024 },
  { id: "1024-4096", label: "1–4 KB", shortLabel: "1–4K", minBytes: 1024, maxBytes: 4096 },
  { id: "4096-16384", label: "4–16 KB", shortLabel: "4–16K", minBytes: 4096, maxBytes: 16384 },
  { id: "16384-65536", label: "16–64 KB", shortLabel: "16–64K", minBytes: 16384, maxBytes: 65536 },
  {
    id: "gte65536",
    label: "≥ 64 KB",
    shortLabel: "64K+",
    minBytes: 65536,
    maxBytes: Number.POSITIVE_INFINITY,
  },
];

/** Index of the size bucket that contains `length` (negative values count as 0 B). */
export function sizeBucketIndex(length: number): number {
  const safe = Number.isFinite(length) && length > 0 ? length : 0;
  let index = 0;
  while (index < SIZE_BUCKETS.length - 1 && safe >= SIZE_BUCKETS[index]!.maxBytes) {
    index += 1;
  }
  return index;
}

/** Nearest-rank percentile over a list sorted ascending; 0 when empty. */
export function nearestRankPercentile(
  sortedAscending: readonly number[],
  fraction: number,
): number {
  const n = sortedAscending.length;
  if (n === 0) return 0;
  const clamped = Math.max(0, Math.min(1, fraction));
  const rank = Math.ceil(clamped * n);
  return sortedAscending[Math.min(n - 1, Math.max(0, rank - 1))] ?? 0;
}
