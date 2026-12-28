import type { HiddenPresetId } from "@shared/contracts/models";
import { hiddenPacketTypeCount } from "@shared/filters/hiddenPackets";
import { parseSearchQuery } from "@shared/search";
import { ArrowDown, ArrowLeftRight, ArrowUp, CircleAlert, Download, Upload } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { MonitorSearchBox } from "@/renderer/features/monitor/search/MonitorSearchBox";
import { MonitorSearchMetaRow } from "@/renderer/features/monitor/search/MonitorSearchMetaRow";
import { type DirectionFilter, splitFilteredPackets } from "@/renderer/lib/packets/packets";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { MonitorClearPopover } from "./MonitorClearPopover";
import { MonitorHiddenPopover } from "./MonitorHiddenPopover";

const TOOL_BUTTON =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2.5 text-label font-medium text-cream-dim outline-none transition-colors hover:border-line-strong hover:bg-surface-3 hover:text-cream focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:pointer-events-none disabled:opacity-40";

const DIRECTIONS: {
  value: DirectionFilter;
  label: string;
  icon: typeof ArrowLeftRight;
  activeClass: string;
  iconClass: string;
}[] = [
  {
    value: "all",
    label: "All",
    icon: ArrowLeftRight,
    activeClass: "bg-surface-4 text-cream",
    iconClass: "text-cream-dim",
  },
  {
    value: "incoming",
    label: "Incoming",
    icon: ArrowDown,
    activeClass: "bg-mint/10 text-mint ring-1 ring-inset ring-mint/25",
    iconClass: "text-mint",
  },
  {
    value: "outgoing",
    label: "Outgoing",
    icon: ArrowUp,
    activeClass: "bg-coral/10 text-coral ring-1 ring-inset ring-coral/25",
    iconClass: "text-coral",
  },
];

export function MonitorToolbar() {
  const filters = useAppStore((state) => state.monitorFilters);
  const packets = useAppStore((state) => state.packets);
  const interceptQueue = useAppStore((state) => state.intercept.queue);
  const appliedSearchQuery = useAppStore((state) => state.appliedSearchQuery);
  const contentSearch = useAppStore((state) => state.contentSearch);
  const hiddenPacketTypes = useAppStore((state) => state.hiddenPacketTypes);
  const proxyVersion = useAppStore((state) => state.proxy.version);
  const settingsVersion = useAppStore((state) => state.settings.version);
  const setMonitorFilters = useAppStore((state) => state.setMonitorFilters);
  const setMonitorView = useAppStore((state) => state.setMonitorView);
  const openCaptureTransfer = useAppStore((state) => state.openCaptureTransfer);
  const clearPackets = useAppStore((state) => state.clearPackets);
  const applyHiddenPreset = useAppStore((state) => state.applyHiddenPreset);
  const clearHiddenPacketTypes = useAppStore((state) => state.clearHiddenPacketTypes);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [hiddenBusy, setHiddenBusy] = useState(false);

  const directionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeVersion = proxyVersion ?? settingsVersion;
  const hiddenEntries = hiddenPacketTypes[activeVersion] ?? [];
  const totalHiddenTypes = hiddenPacketTypeCount(hiddenPacketTypes);

  const packetCount = packets.length;
  const appliedParsed = useMemo(() => parseSearchQuery(appliedSearchQuery), [appliedSearchQuery]);
  const trimmedApplied = appliedSearchQuery.trim();
  const contentMatchesQuery = contentSearch.query === trimmedApplied;
  const contentError =
    appliedParsed.requiresContent && contentMatchesQuery && contentSearch.status === "error";
  const contentPending =
    appliedParsed.requiresContent &&
    !contentError &&
    !(contentMatchesQuery && contentSearch.results !== null);
  const contentResults = contentMatchesQuery ? contentSearch.results : null;

  const { visible, hidden } = useMemo(
    () =>
      splitFilteredPackets(packets, {
        direction: filters.direction,
        parsed: appliedParsed,
        contentResults: contentPending || contentError ? null : contentResults,
        hiddenPacketTypes,
      }),
    [
      packets,
      filters.direction,
      appliedParsed,
      contentPending,
      contentError,
      contentResults,
      hiddenPacketTypes,
    ],
  );

  const contentHitPackets = useMemo(() => {
    if (!appliedParsed.requiresContent || !contentResults) return 0;
    let count = 0;
    for (const packet of visible) {
      const result = contentResults[packet.id];
      if (result && result.views.length > 0) count += 1;
    }
    return count;
  }, [appliedParsed.requiresContent, contentResults, visible]);

  const handleDirectionKeyDown = (event: ReactKeyboardEvent<HTMLElement>, index: number) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown"
    ) {
      return;
    }
    event.preventDefault();
    const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const nextIndex = (index + delta + DIRECTIONS.length) % DIRECTIONS.length;
    const next = DIRECTIONS[nextIndex];
    if (!next) return;
    setMonitorFilters({ direction: next.value });
    directionRefs.current[nextIndex]?.focus();
  };

  // If the capture empties while the confirmation popover is open, dismiss it.
  useEffect(() => {
    if (packetCount === 0) setClearOpen(false);
  }, [packetCount]);

  const handleConfirmClear = async () => {
    if (clearing) return;
    setClearing(true);
    await clearPackets();
    setClearing(false);
    setClearOpen(false);
  };

  const handlePreset = async (preset: HiddenPresetId) => {
    if (hiddenBusy) return;
    setHiddenBusy(true);
    await applyHiddenPreset(activeVersion, preset);
    setHiddenBusy(false);
  };

  const handleShowAllHidden = async () => {
    if (hiddenBusy || totalHiddenTypes === 0) return;
    setHiddenBusy(true);
    await clearHiddenPacketTypes();
    setHiddenBusy(false);
    setHiddenOpen(false);
  };

  return (
    <div className="relative z-30 border-b border-line bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="radiogroup"
          aria-label="Packet direction"
          className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-line bg-ink p-0.5"
        >
          {DIRECTIONS.map((entry, index) => {
            const active = filters.direction === entry.value;
            const Icon = entry.icon;
            return (
              <button
                key={entry.value}
                ref={(element) => {
                  directionRefs.current[index] = element;
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setMonitorFilters({ direction: entry.value })}
                onKeyDown={(event) => handleDirectionKeyDown(event, index)}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-label font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cheese/50",
                  active
                    ? entry.activeClass
                    : "text-cream-dim hover:bg-white/[0.04] hover:text-cream",
                )}
              >
                <Icon
                  className={cn("size-3.5", active ? entry.iconClass : "text-cream-faint")}
                  aria-hidden="true"
                />
                {entry.label}
              </button>
            );
          })}
        </div>

        <span className="mx-0.5 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

        <MonitorSearchBox />

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div
            aria-live="polite"
            title="Visible packets out of captured packets"
            className="mr-1 flex items-center gap-1.5 font-mono text-caption tabular-nums whitespace-nowrap"
          >
            {contentPending ? (
              <>
                <Spinner className="size-3.5 text-cheese-soft" />
                <span className="text-cream-faint">Searching…</span>
              </>
            ) : contentError ? (
              <span className="inline-flex items-center gap-1 text-rose-300">
                <CircleAlert className="size-3.5" aria-hidden="true" />
                Search failed
              </span>
            ) : (
              <>
                <span className="text-cream">{formatCount(visible.length)}</span>{" "}
                <span className="text-cream-faint">of {formatCount(packetCount)}</span>
                {appliedParsed.requiresContent && contentHitPackets > 0 ? (
                  <>
                    {" "}
                    <span
                      className="text-cream-faint"
                      title="Visible packets with matches inside Strings, JSON, or Hex"
                    >
                      · <span className="text-cheese-soft">{formatCount(contentHitPackets)}</span>{" "}
                      content
                    </span>
                  </>
                ) : null}
                {interceptQueue.length > 0 ? (
                  <>
                    {" "}
                    <span
                      className="text-amber-200"
                      title="Held by interception and pinned at the top of the list"
                    >
                      · {formatCount(interceptQueue.length)} held
                    </span>
                  </>
                ) : null}
                {hidden.length > 0 ? (
                  <>
                    {" "}
                    <span
                      className="text-cream-dim"
                      title="Rows hidden by view-only hidden packet types"
                    >
                      · {formatCount(hidden.length)} hidden
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleShowAllHidden()}
                      disabled={hiddenBusy}
                      title="Clear hidden packet types and show every row"
                      className="ml-0.5 rounded-sm text-caption font-medium text-cheese-soft underline-offset-2 outline-none transition-colors hover:text-cheese-bright hover:underline focus-visible:ring-2 focus-visible:ring-cheese/50 disabled:opacity-50"
                    >
                      Show all
                    </button>
                  </>
                ) : null}
              </>
            )}
          </div>
          <button
            type="button"
            aria-label="Export capture"
            title={
              packetCount === 0
                ? "Capture a few packets before exporting"
                : "Export this capture as a .cheese archive or ReplayMod .mcpr replay"
            }
            disabled={packetCount === 0}
            onClick={() => {
              setHiddenOpen(false);
              setClearOpen(false);
              openCaptureTransfer("export");
            }}
            className={TOOL_BUTTON}
          >
            <Download className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Export</span>
          </button>
          <button
            type="button"
            aria-label="Import capture"
            title="Import a .cheese capture or ReplayMod .mcpr replay"
            onClick={() => {
              setHiddenOpen(false);
              setClearOpen(false);
              openCaptureTransfer("import");
            }}
            className={TOOL_BUTTON}
          >
            <Upload className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Import</span>
          </button>
          <MonitorHiddenPopover
            open={hiddenOpen}
            activeVersion={activeVersion}
            hiddenEntries={hiddenEntries}
            totalHiddenTypes={totalHiddenTypes}
            hiddenVisibleCount={hidden.length}
            busy={hiddenBusy}
            onToggle={() => {
              setClearOpen(false);
              setHiddenOpen((open) => !open);
            }}
            onDismiss={() => setHiddenOpen(false)}
            onApplyPreset={(preset) => void handlePreset(preset)}
            onShowAll={() => void handleShowAllHidden()}
            onManage={() => {
              setHiddenOpen(false);
              setMonitorView("filters");
            }}
          />
          <MonitorClearPopover
            open={clearOpen}
            packetCount={packetCount}
            clearing={clearing}
            onToggle={() => {
              setHiddenOpen(false);
              setClearOpen((open) => !open);
            }}
            onDismiss={() => setClearOpen(false)}
            onCancel={() => setClearOpen(false)}
            onConfirm={() => void handleConfirmClear()}
          />
        </div>
      </div>

      <MonitorSearchMetaRow />
    </div>
  );
}
