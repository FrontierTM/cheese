import { packetExportBaseName } from "@shared/contracts/exports";
import type {
  ByteRange,
  ContentView,
  JsonMatch,
  PacketContentMatches,
} from "@shared/contracts/models";
import { parseSearchQuery } from "@shared/search";
import { Info } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PacketRenderTab } from "@/renderer/features/monitor/render/PacketRenderTab";
import { WikiTab } from "@/renderer/features/monitor/wiki/WikiTab";
import { ExportLocationDialog } from "@/renderer/features/transfer/ExportLocationDialog";
import { useAppStore } from "@/renderer/store/appStore";
import { PacketDetailActions } from "./PacketDetailActions";
import { PacketDetailHeader } from "./PacketDetailHeader";
import { DetailEmpty, DetailErrorState, DetailSkeleton, MatchBar } from "./PacketDetailParts";
import { PacketDetailTabs } from "./PacketDetailTabs";
import { PreviewPane } from "./PacketPreviewPane";
import {
  buildMatchIndexByView,
  clipMatchesToPreview,
  type DetailTab,
  getPacketActionState,
  hasPacketRender,
  otherContentViewsWithMatches,
  type PacketActionKind,
  pickAutoContentTab,
  resolveVisibleDetailTab,
} from "./packetDetailModel";
import { usePacketFieldLink } from "./usePacketFieldLink";

const EMPTY_MATCH_CURSORS: Record<ContentView, number> = { strings: 0, json: 0, hex: 0 };

export function PacketDetailPanel({ stacked }: { stacked: boolean }) {
  const summary = useAppStore((state) =>
    state.selectedPacketId === null
      ? null
      : (state.packets.find((packet) => packet.id === state.selectedPacketId) ?? null),
  );
  const detail = useAppStore((state) =>
    state.selectedPacketId === null ? null : (state.detailCache[state.selectedPacketId] ?? null),
  );
  const loadState = useAppStore((state) =>
    state.selectedPacketId === null ? null : (state.detailLoads[state.selectedPacketId] ?? null),
  );
  const wikiUrl = useAppStore((state) => state.wikiUrl);
  const proxyActive = useAppStore((state) => state.proxy.status === "listening");
  const selectPacket = useAppStore((state) => state.selectPacket);
  const loadPacketDetail = useAppStore((state) => state.loadPacketDetail);
  const deletePacket = useAppStore((state) => state.deletePacket);
  const savePacket = useAppStore((state) => state.savePacket);
  const resendPacket = useAppStore((state) => state.resendPacket);
  const hidePacketType = useAppStore((state) => state.hidePacketType);
  const selectedPacketId = useAppStore((state) => state.selectedPacketId);
  const appliedSearchQuery = useAppStore((state) => state.appliedSearchQuery);
  const contentSearch = useAppStore((state) => state.contentSearch);
  const packetMatchesState = useAppStore((state) => state.packetMatches);
  const loadPacketMatches = useAppStore((state) => state.loadPacketMatches);

  const [activeTab, setActiveTab] = useState<DetailTab>("hex");
  const [pendingAction, setPendingAction] = useState<PacketActionKind | null>(null);
  const [saveTarget, setSaveTarget] = useState<{
    id: number;
    name: string;
    filename: string;
  } | null>(null);
  const [matchCursors, setMatchCursors] =
    useState<Record<ContentView, number>>(EMPTY_MATCH_CURSORS);
  const [renderUnavailableIds, setRenderUnavailableIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const autoTabKeyRef = useRef<string | null>(null);

  const markRenderUnavailable = useCallback((detailId: number) => {
    setRenderUnavailableIds((current) => {
      if (current.has(detailId)) return current;
      const next = new Set(current);
      next.add(detailId);
      return next;
    });
  }, []);
  const renderAvailable =
    hasPacketRender(summary, detail) && !(detail !== null && renderUnavailableIds.has(detail.id));
  const visibleTab = resolveVisibleDetailTab(activeTab, renderAvailable);

  /* ------------------- Field map and Hex ↔ JSON linking ------------------ */

  const [splitLinked, setSplitLinked] = useState(false);
  const {
    fieldMap,
    fieldMapStatus,
    activeLink,
    linkedField,
    hexScrollRequest,
    handleJsonFieldHover,
    handleByteHoverField,
    handleJsonFieldPin,
    handleBytePinField,
    handleClearLink,
  } = usePacketFieldLink(selectedPacketId);

  const appliedParsed = useMemo(() => parseSearchQuery(appliedSearchQuery), [appliedSearchQuery]);
  const trimmedApplied = appliedSearchQuery.trim();
  const contentActive = appliedParsed.requiresContent;
  const matchesKey =
    selectedPacketId !== null && contentActive
      ? `${selectedPacketId}\u0000${trimmedApplied}`
      : null;
  const matchesForPacket: PacketContentMatches | null =
    matchesKey !== null &&
    packetMatchesState.key === matchesKey &&
    packetMatchesState.status === "ready"
      ? packetMatchesState.data
      : null;
  const contentResultForSelected =
    selectedPacketId !== null && contentActive && contentSearch.query === trimmedApplied
      ? contentSearch.results?.[selectedPacketId]
      : undefined;
  const contentHitViews = contentResultForSelected?.views ?? null;

  // Load detailed match locations for the selected packet (only when it has content hits).
  useEffect(() => {
    if (selectedPacketId === null || !contentActive) return;
    if (!contentHitViews || contentHitViews.length === 0) return;
    void loadPacketMatches(selectedPacketId, trimmedApplied);
  }, [selectedPacketId, contentActive, trimmedApplied, contentHitViews, loadPacketMatches]);

  // Reset per-view match cursors whenever the selected packet or query changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cursor reset is keyed by matchesKey only
  useEffect(() => {
    setMatchCursors(EMPTY_MATCH_CURSORS);
  }, [matchesKey]);

  // The save-location popup belongs to the packet that was selected when it opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close the popup on selection changes
  useEffect(() => {
    setSaveTarget(null);
  }, [selectedPacketId]);

  // Auto-select the detail tab that best matches the active content search.
  useEffect(() => {
    if (matchesKey === null || matchesForPacket === null) return;
    if (autoTabKeyRef.current === matchesKey) return;
    autoTabKeyRef.current = matchesKey;
    const target = pickAutoContentTab(appliedParsed.preferredViews, matchesForPacket.counts);
    if (target) setActiveTab(target);
  }, [matchesKey, matchesForPacket, appliedParsed.preferredViews]);

  // When Render is open and the selected packet cannot be rendered, fall back to Json.
  useEffect(() => {
    if (visibleTab !== activeTab) setActiveTab(visibleTab);
  }, [visibleTab, activeTab]);

  // Byte offsets beyond the 64 KB preview cannot be highlighted in the hex/strings viewers.
  const previewBytes = detail ? detail.preview.rawHex.length / 2 : 0;
  const hexMatches = useMemo<readonly ByteRange[]>(
    () => (matchesForPacket ? clipMatchesToPreview(matchesForPacket.hex, previewBytes) : []),
    [matchesForPacket, previewBytes],
  );
  const stringMatches = useMemo<readonly ByteRange[]>(
    () => (matchesForPacket ? clipMatchesToPreview(matchesForPacket.strings, previewBytes) : []),
    [matchesForPacket, previewBytes],
  );
  const jsonMatches = useMemo<readonly JsonMatch[]>(
    () => matchesForPacket?.json ?? [],
    [matchesForPacket],
  );

  const actionState = getPacketActionState(summary, proxyActive, pendingAction);
  const metadataOnly = actionState.metadataOnly;

  const runAction = async (kind: PacketActionKind) => {
    if (!summary || pendingAction !== null) return;
    const packetId = summary.id;
    if (kind === "save") {
      setSaveTarget({
        id: packetId,
        name: summary.name,
        filename: `${packetExportBaseName(packetId, summary.name)}.json`,
      });
      return;
    }
    setPendingAction(kind);
    if (kind === "delete") await deletePacket(packetId);
    else if (kind === "resend") await resendPacket(packetId);
    else await hidePacketType(summary);
    setPendingAction(null);
  };

  const handleSaveConfirm = async (directory: string | undefined): Promise<string | null> => {
    if (!saveTarget) return "The packet is no longer selected.";
    setPendingAction("save");
    const result = await savePacket(saveTarget.id, directory);
    setPendingAction(null);
    return result.ok ? null : result.error.message;
  };

  const actionBar = (
    <PacketDetailActions
      actionState={actionState}
      pendingAction={pendingAction}
      onAction={(kind) => void runAction(kind)}
    />
  );

  if (!summary) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DetailEmpty />
        {actionBar}
      </div>
    );
  }

  const validation =
    detail?.validation ??
    (summary.validity === "invalid"
      ? {
          validity: "invalid" as const,
          reason: "decode_error" as const,
          diagnostic: summary.diagnostic,
          rawBytes: summary.length,
        }
      : undefined);
  const validationDiagnostic =
    validation?.diagnostic ?? summary.diagnostic ?? "Packet could not be decoded.";
  const activeView: ContentView | null =
    visibleTab === "hex" || visibleTab === "json" || visibleTab === "strings" ? visibleTab : null;
  const matchCounts = {
    hex: hexMatches.length,
    json: jsonMatches.length,
    strings: stringMatches.length,
  };
  const navigableCount = activeView ? matchCounts[activeView] : 0;
  const matchIndexByView = buildMatchIndexByView(matchCursors, matchCounts);
  const safeMatchIndex = (activeView ? matchIndexByView[activeView] : null) ?? 0;

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">
        <PacketDetailHeader
          summary={summary}
          stacked={stacked}
          validation={validation}
          validationDiagnostic={validationDiagnostic}
          metadataOnly={metadataOnly}
          onBack={() => selectPacket(null)}
        />

        <PacketDetailTabs
          activeTab={visibleTab}
          onTabChange={setActiveTab}
          matchesForPacket={matchesForPacket}
          showRender={renderAvailable}
        />

        {matchesForPacket && activeView ? (
          <MatchBar
            view={activeView}
            navigable={navigableCount}
            total={matchesForPacket.counts[activeView] ?? 0}
            index={safeMatchIndex}
            previewTruncated={
              activeView === "json"
                ? (detail?.preview.jsonTruncated ?? false)
                : activeView === "hex"
                  ? (detail?.preview.hexTruncated ?? false)
                  : (detail?.preview.stringsTruncated ?? false)
            }
            capped={matchesForPacket.truncated}
            otherViews={otherContentViewsWithMatches(matchesForPacket.counts, activeView)}
            onStep={(delta) => {
              if (!activeView || navigableCount <= 1) return;
              setMatchCursors((current) => ({
                ...current,
                [activeView]: (safeMatchIndex + delta + navigableCount) % navigableCount,
              }));
            }}
          />
        ) : null}

        {/* Tab content */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {visibleTab === "wiki" ? (
            <WikiTab packet={summary} wikiUrl={wikiUrl} />
          ) : metadataOnly ? (
            <div
              role="tabpanel"
              id={`detail-panel-${visibleTab}`}
              aria-labelledby={`detail-tab-${visibleTab}`}
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 border-t border-line px-6 py-8 text-center"
            >
              <Info className="size-5 text-amber-300" aria-hidden="true" />
              <p className="text-body font-medium text-cream">Payload not retained</p>
              <p className="max-w-[340px] font-minecraft text-label leading-relaxed text-cream-dim">
                This packet was captured at the Metadata detail level. Only summary metadata is
                available; open Minecraft.Wiki for reference or capture at Full detail next time.
              </p>
            </div>
          ) : loadState?.status === "error" && !detail ? (
            <DetailErrorState
              error={loadState.error}
              onRetry={() => void loadPacketDetail(summary.id, true)}
            />
          ) : !detail ? (
            <DetailSkeleton />
          ) : visibleTab === "render" ? (
            <PacketRenderTab
              key={detail.id}
              detail={detail}
              onUnsupported={() => markRenderUnavailable(detail.id)}
            />
          ) : (
            <PreviewPane
              key={visibleTab}
              tab={visibleTab}
              detail={detail}
              hexMatches={hexMatches}
              stringMatches={stringMatches}
              jsonMatches={jsonMatches}
              matchIndexByView={matchIndexByView}
              fieldMap={fieldMap}
              fieldMapStatus={fieldMapStatus}
              splitLinked={splitLinked}
              onToggleSplit={() => setSplitLinked((value) => !value)}
              activeLink={activeLink}
              linkedField={linkedField}
              hexScrollRequest={hexScrollRequest}
              onByteHoverField={handleByteHoverField}
              onBytePinField={handleBytePinField}
              onJsonFieldHover={handleJsonFieldHover}
              onJsonFieldPin={handleJsonFieldPin}
              onClearLink={handleClearLink}
            />
          )}
        </div>

        {/* Action bar */}
        {actionBar}
      </div>
      {saveTarget ? (
        <ExportLocationDialog
          title="Save packet"
          description={`Save ${saveTarget.name} as a standalone JSON packet document.`}
          filename={saveTarget.filename}
          confirmLabel="Save here"
          onClose={() => setSaveTarget(null)}
          onConfirm={handleSaveConfirm}
        />
      ) : null}
    </>
  );
}
