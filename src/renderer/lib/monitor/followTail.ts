/** Follow-tail starts on: live captures should track the newest packet until the reader scrolls away. */
export const DEFAULT_FOLLOW_TAIL = true;

/** Sub-pixel layout jitter should not count as leaving the newest row. */
export const FOLLOW_TAIL_TOP_TOLERANCE_PX = 1;

/** Whether a vertical scroll offset has moved off the newest row pinned at the top. */
export function hasScrolledAwayFromNewest(scrollTop: number): boolean {
  return Number.isFinite(scrollTop) && scrollTop > FOLLOW_TAIL_TOP_TOLERANCE_PX;
}

/**
 * The list is newest-first, so following pins the virtualizer's start edge.
 * While paused, end anchoring keeps the packet under the reader stable when
 * newer packets are prepended above it.
 */
export function anchorModeForFollowTail(followTail: boolean): "start" | "end" {
  return followTail ? "start" : "end";
}
