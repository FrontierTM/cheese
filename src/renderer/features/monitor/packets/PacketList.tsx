import { parseSearchQuery } from "@shared/search";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type UIEvent as ReactUIEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  anchorModeForFollowTail,
  hasScrolledAwayFromNewest,
} from "@/renderer/lib/monitor/followTail";
import { splitFilteredPackets } from "@/renderer/lib/packets/packets";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { FollowTailButton } from "./FollowTailButton";
import { InterceptRow } from "./InterceptRow";
import {
  ListEmptyAll,
  ListEmptyHidden,
  ListEmptyNoMatches,
  ListSearching,
} from "./PacketListStates";
import { PacketRow } from "./PacketRow";
import {
  buildHighlightMap,
  buildMonitorListEntries,
  INTERCEPT_ROW_ID_PREFIX,
  LIST_GRID,
  ROW_HEIGHT,
  ROW_ID_PREFIX,
} from "./packetListModel";

export function PacketList() {
  const packets = useAppStore((state) => state.packets);
  const interceptQueue = useAppStore((state) => state.intercept.queue);
  const filters = useAppStore((state) => state.monitorFilters);
  const appliedSearchQuery = useAppStore((state) => state.appliedSearchQuery);
  const contentSearch = useAppStore((state) => state.contentSearch);
  const savedFilters = useAppStore((state) => state.filters);
  const filterEvaluation = useAppStore((state) => state.filterEvaluation);
  const hiddenPacketTypes = useAppStore((state) => state.hiddenPacketTypes);
  const selectedPacketId = useAppStore((state) => state.selectedPacketId);
  const selectedInterceptId = useAppStore((state) => state.selectedInterceptId);
  const detailCache = useAppStore((state) => state.detailCache);
  const packetPreviews = useAppStore((state) => state.packetPreviews);
  const selectPacket = useAppStore((state) => state.selectPacket);
  const selectInterceptPacket = useAppStore((state) => state.selectInterceptPacket);
  const ensurePacketPreviews = useAppStore((state) => state.ensurePacketPreviews);
  const setMonitorFilters = useAppStore((state) => state.setMonitorFilters);
  const followTail = useAppStore((state) => state.followTail);
  const setFollowTail = useAppStore((state) => state.setFollowTail);
  const hidePacketType = useAppStore((state) => state.hidePacketType);
  const clearHiddenPacketTypes = useAppStore((state) => state.clearHiddenPacketTypes);

  const appliedParsed = useMemo(() => parseSearchQuery(appliedSearchQuery), [appliedSearchQuery]);
  const trimmedApplied = appliedSearchQuery.trim();
  const contentMatchesQuery = contentSearch.query === trimmedApplied;
  const contentResults = contentMatchesQuery ? contentSearch.results : null;
  const contentError =
    appliedParsed.requiresContent && contentMatchesQuery && contentSearch.status === "error"
      ? contentSearch.error
      : null;
  const contentReady =
    !appliedParsed.requiresContent ||
    (contentMatchesQuery && contentSearch.results !== null && contentSearch.status !== "error");
  const contentPending =
    appliedParsed.requiresContent && !contentReady && contentSearch.status !== "error";

  const { visible, hidden: hiddenMatches } = useMemo(
    () =>
      splitFilteredPackets(packets, {
        direction: filters.direction,
        parsed: appliedParsed,
        contentResults: contentReady ? contentResults : null,
        hiddenPacketTypes,
      }),
    [packets, filters.direction, appliedParsed, contentReady, contentResults, hiddenPacketTypes],
  );

  const highlightMap = useMemo(
    () => buildHighlightMap(savedFilters, filterEvaluation.results),
    [savedFilters, filterEvaluation.results],
  );

  // Held intercept packets stay pinned above captured traffic and ignore
  // search/hidden filters so a paused packet can never disappear.
  const entries = useMemo(
    () => buildMonitorListEntries(interceptQueue, visible),
    [interceptQueue, visible],
  );
  const newestEntryKey = entries[0]?.key ?? null;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const getItemKey = useCallback(
    (index: number) => entries[index]?.key ?? String(index),
    [entries],
  );
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    getItemKey,
    anchorTo: anchorModeForFollowTail(followTail),
  });

  const selectedIndex =
    selectedInterceptId !== null
      ? entries.findIndex(
          (entry) => entry.kind === "intercept" && entry.item.id === selectedInterceptId,
        )
      : selectedPacketId !== null
        ? entries.findIndex(
            (entry) => entry.kind === "packet" && entry.packet.id === selectedPacketId,
          )
        : -1;
  const selectedVisible = selectedIndex >= 0;
  const selectedEntry = selectedVisible ? entries[selectedIndex] : undefined;
  const activeDescendant =
    selectedEntry?.kind === "intercept"
      ? `${INTERCEPT_ROW_ID_PREFIX}${selectedEntry.item.id}`
      : selectedEntry?.kind === "packet"
        ? `${ROW_ID_PREFIX}${selectedEntry.packet.id}`
        : undefined;

  // When the list mounts with a selection already set (Stats/Filters jumps to a
  // packet), bring that row into view once and pause following when it is not
  // the newest row. Later selections keep the existing scroll rules.
  const initialSelection = useRef({
    interceptId: selectedInterceptId,
    packetId: selectedPacketId,
  });
  const skipNextFollowScroll = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the selection present at mount is scrolled to
  useEffect(() => {
    const { interceptId, packetId } = initialSelection.current;
    const index = entries.findIndex((entry) =>
      interceptId !== null
        ? entry.kind === "intercept" && entry.item.id === interceptId
        : entry.kind === "packet" && entry.packet.id === packetId,
    );
    if (index < 0) return;
    skipNextFollowScroll.current = true;
    if (index > 0 || interceptId !== null) setFollowTail(false);
    virtualizer.scrollToIndex(index, { align: "center" });
  }, []);

  // Follow-tail jumps to the newest row whenever following turns on or the
  // newest visible entry changes (new capture, held packet, filter, or deletion).
  useEffect(() => {
    const skip = skipNextFollowScroll.current;
    skipNextFollowScroll.current = false;
    if (!followTail || newestEntryKey === null || skip) return;
    virtualizer.scrollToOffset(0, { behavior: "auto" });
  }, [followTail, newestEntryKey, virtualizer]);

  const handleScroll = (event: ReactUIEvent<HTMLDivElement>) => {
    if (followTail && hasScrolledAwayFromNewest(event.currentTarget.scrollTop)) {
      setFollowTail(false);
    }
  };

  const jumpToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
    virtualizer.scrollToOffset(0, { behavior: "auto" });
  }, [virtualizer]);

  const handleSelectIndex = (index: number) => {
    const entry = entries[index];
    if (!entry) return;
    if (entry.kind === "intercept") {
      setFollowTail(false);
      selectInterceptPacket(entry.item.id);
    } else {
      if (index > 0) setFollowTail(false);
      selectPacket(entry.packet.id);
    }
    virtualizer.scrollToIndex(index, { align: "auto" });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (entries.length === 0) return;
    const currentIndex = selectedIndex;

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        handleSelectIndex(currentIndex < 0 ? 0 : Math.min(entries.length - 1, currentIndex + 1));
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        handleSelectIndex(currentIndex < 0 ? 0 : Math.max(0, currentIndex - 1));
        break;
      }
      case "Home": {
        event.preventDefault();
        handleSelectIndex(0);
        break;
      }
      case "End": {
        event.preventDefault();
        handleSelectIndex(entries.length - 1);
        break;
      }
      default:
        break;
    }
  };

  const virtualItems = virtualizer.getVirtualItems();
  const visiblePreviewKey = virtualItems
    .map((item) => {
      const entry = entries[item.index];
      return entry?.kind === "packet" ? entry.packet.id : null;
    })
    .filter((id): id is number => id !== null)
    .join(",");
  useEffect(() => {
    if (!visiblePreviewKey) return;
    ensurePacketPreviews(visiblePreviewKey.split(",").map(Number));
  }, [visiblePreviewKey, ensurePacketPreviews]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          LIST_GRID,
          "h-8 shrink-0 border-b border-line bg-surface-2 pr-3 text-micro font-medium text-cream-faint",
        )}
      >
        <span className="pr-2 text-right">#</span>
        <span className="pl-1.5">Name</span>
        <span className="text-right">Length</span>
        <span className="text-right">Time</span>
        <span className="sr-only">Hide packet type</span>
      </div>

      {packets.length === 0 && interceptQueue.length === 0 ? (
        <ListEmptyAll />
      ) : contentPending && entries.length === 0 ? (
        <ListSearching query={appliedSearchQuery.trim()} />
      ) : entries.length === 0 && hiddenMatches.length > 0 ? (
        <ListEmptyHidden
          count={hiddenMatches.length}
          onShowAll={() => void clearHiddenPacketTypes()}
          onReset={() => setMonitorFilters({ direction: "all", query: "" })}
        />
      ) : entries.length === 0 ? (
        <ListEmptyNoMatches
          error={contentError?.message}
          onReset={() => setMonitorFilters({ direction: "all", query: "" })}
        />
      ) : (
        <div
          ref={scrollRef}
          role="listbox"
          aria-label="Packets"
          aria-activedescendant={activeDescendant}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          onScroll={handleScroll}
          className="relative min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cheese/40"
        >
          <div
            className="relative w-full"
            style={{ height: virtualizer.getTotalSize() }}
            role="presentation"
          >
            {virtualItems.map((item) => {
              const entry = entries[item.index];
              if (!entry) return null;
              return (
                <div
                  key={item.key}
                  className="absolute left-0 top-0 w-full"
                  style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                >
                  {entry.kind === "intercept" ? (
                    <InterceptRow
                      item={entry.item}
                      selected={selectedInterceptId === entry.item.id}
                      onSelect={(id) => {
                        selectInterceptPacket(id);
                        scrollRef.current?.focus({ preventScroll: true });
                      }}
                    />
                  ) : (
                    <PacketRow
                      packet={entry.packet}
                      preview={packetPreviews[entry.packet.id]}
                      selected={
                        selectedInterceptId === null && entry.packet.id === selectedPacketId
                      }
                      highlight={highlightMap.get(entry.packet.id)}
                      contentResult={contentResults?.[entry.packet.id]}
                      validation={detailCache[entry.packet.id]?.validation}
                      onSelect={(id) => {
                        selectPacket(id);
                        scrollRef.current?.focus({ preventScroll: true });
                      }}
                      onHideType={(target) => void hidePacketType(target)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface px-3 py-1.5">
        <FollowTailButton onJumpToTop={jumpToTop} />
        <span className="hidden font-mono text-micro text-cream-faint md:inline">
          ↑ ↓ browse · / search
        </span>
      </div>
    </div>
  );
}
