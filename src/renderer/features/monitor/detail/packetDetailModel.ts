import type { ByteRange, ContentView, PacketDetail, PacketSummary } from "@shared/contracts/models";
import { buildPacketRenderScene, hasDedicatedPacketRenderer } from "@shared/minecraft";
import { isResendableState, stateLabel } from "@/renderer/lib/packets/protocol";

const CONTENT_TAB_FALLBACK: readonly ContentView[] = ["strings", "json", "hex"];

export type DetailTab = "hex" | "json" | "render" | "strings" | "wiki";

export type PacketActionKind = "delete" | "save" | "resend" | "hide";

export interface PacketActionState {
  hasSelection: boolean;
  metadataOnly: boolean;
  busy: boolean;
  actionsDisabled: boolean;
  resendable: boolean;
  payloadUnavailableReason?: string;
  saveDisabled: boolean;
  resendDisabled: boolean;
  deleteTitle?: string;
  saveTitle: string;
  resendTitle?: string;
  hideDisabled: boolean;
  hideTitle?: string;
  hintText: string;
}

export function getPacketActionState(
  summary: PacketSummary | null,
  proxyActive: boolean,
  pendingAction: PacketActionKind | null,
): PacketActionState {
  const hasSelection = summary !== null;
  const metadataOnly = summary?.metadataOnly === true;
  const busy = pendingAction !== null;
  const actionsDisabled = !hasSelection || !proxyActive || busy;
  const resendable = summary !== null && isResendableState(summary.state);
  const payloadUnavailableReason = metadataOnly
    ? "Payload not retained: this packet was captured at the Metadata detail level."
    : undefined;
  const saveDisabled = actionsDisabled || metadataOnly;
  const resendDisabled = actionsDisabled || !resendable || metadataOnly;

  const baseDisabledReason = !hasSelection
    ? "Select a packet first."
    : !proxyActive
      ? "Actions are disabled while the proxy is stopped."
      : undefined;
  const busyReason = busy ? "Another action is in progress." : undefined;
  const resendStateReason =
    summary && proxyActive && !resendable
      ? `Resend is only available for configuration and play packets (this packet is ${stateLabel(summary.state)}).`
      : undefined;
  const deleteTitle = baseDisabledReason ?? busyReason;
  const saveTitle = payloadUnavailableReason ?? deleteTitle ?? "Save this packet as JSON";
  const resendTitle =
    payloadUnavailableReason ?? resendStateReason ?? baseDisabledReason ?? busyReason;
  const hideDisabled = !hasSelection || busy;
  const hideTitle = !hasSelection ? "Select a packet first." : busyReason;

  const hintText = !hasSelection
    ? "Select a packet to enable actions."
    : metadataOnly
      ? "Metadata-only capture · payload was not retained."
      : !proxyActive
        ? "Actions are paused while the proxy is stopped."
        : "Resend replays this packet on the active session.";

  return {
    hasSelection,
    metadataOnly,
    busy,
    actionsDisabled,
    resendable,
    payloadUnavailableReason,
    saveDisabled,
    resendDisabled,
    deleteTitle,
    saveTitle,
    resendTitle,
    hideDisabled,
    hideTitle,
    hintText,
  };
}

export function clipMatchesToPreview(
  ranges: readonly ByteRange[],
  previewBytes: number,
): ByteRange[] {
  const result: ByteRange[] = [];
  for (const range of ranges) {
    if (range.start >= previewBytes) continue;
    result.push({ start: range.start, end: Math.min(range.end, previewBytes) });
  }
  return result;
}

export function clampMatchIndex(cursor: number, count: number): number | null {
  if (count <= 0) return null;
  return Math.min(Math.max(0, cursor), count - 1);
}

export function resolveDetailTabNavigation(
  index: number,
  key: string,
  tabCount: number,
): number | null {
  if (tabCount <= 0) return null;
  if (key === "ArrowLeft") return (index - 1 + tabCount) % tabCount;
  if (key === "ArrowRight") return (index + 1) % tabCount;
  if (key === "Home") return 0;
  if (key === "End") return tabCount - 1;
  return null;
}

/** Switch away from Render when the selected packet has no renderable scene. */
export function resolveVisibleDetailTab(activeTab: DetailTab, renderAvailable: boolean): DetailTab {
  return activeTab === "render" && !renderAvailable ? "json" : activeTab;
}

function previewJsonValue(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * Whether the Render tab should be shown for the selected packet. Static packet
 * support hides unrelated packets immediately; once the preview is available we
 * also hide data-dependent fallbacks (for example a registry-only dialog id).
 */
export function hasPacketRender(
  summary: PacketSummary | null,
  detail: PacketDetail | null,
): boolean {
  if (!summary || summary.metadataOnly) return false;
  if (!hasDedicatedPacketRenderer(summary.name, summary.direction)) return false;
  if (!detail || detail.id !== summary.id) return true;
  if (detail.preview.jsonTruncated) return true;
  const preview = previewJsonValue(detail.preview.json);
  if (!preview.ok) return false;
  const scene = buildPacketRenderScene({
    version: detail.version,
    state: detail.state,
    direction: detail.direction,
    name: detail.name,
    data: preview.value,
    entities: detail.entities ?? summary.entities,
  });
  return scene.kind !== "unsupported";
}

/** Pick the first content view with matches, honoring search-query preference order. */
export function pickAutoContentTab(
  preferredViews: readonly ContentView[],
  counts: Record<ContentView, number>,
): ContentView | null {
  const ordered = [
    ...preferredViews,
    ...CONTENT_TAB_FALLBACK.filter((view) => !preferredViews.includes(view)),
  ];
  return ordered.find((view) => (counts[view] ?? 0) > 0) ?? null;
}

export function buildMatchIndexByView(
  cursors: Record<ContentView, number>,
  counts: Record<ContentView, number>,
): Record<ContentView, number | null> {
  return {
    hex: clampMatchIndex(cursors.hex ?? 0, counts.hex),
    json: clampMatchIndex(cursors.json ?? 0, counts.json),
    strings: clampMatchIndex(cursors.strings ?? 0, counts.strings),
  };
}

export function otherContentViewsWithMatches(
  counts: Record<ContentView, number>,
  activeView: ContentView,
): ContentView[] {
  return CONTENT_TAB_FALLBACK.filter((view) => view !== activeView && (counts[view] ?? 0) > 0);
}
