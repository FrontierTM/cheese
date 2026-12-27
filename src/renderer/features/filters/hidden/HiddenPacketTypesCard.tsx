import type { HiddenPacketType, HiddenPresetId, PacketTypeInfo } from "@shared/contracts/models";
import {
  augmentPacketTypesWithCapture,
  HIDDEN_PRESETS,
  hiddenPacketTypeKey,
  toggleHiddenPacketType,
} from "@shared/filters/hiddenPackets";
import { EyeOff, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/renderer/components/ui/actions/Button";
import { IconButton } from "@/renderer/components/ui/actions/IconButton";
import { SearchInput } from "@/renderer/components/ui/forms/Input";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { FilterSelect } from "@/renderer/features/filters/FiltersControls";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { action } from "@/renderer/lib/platform/rpc";
import { formatCount } from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { HiddenPacketTypesList } from "./HiddenPacketTypesList";
import {
  compareVersionLabels,
  countCapturedHiddenPackets,
  countCapturedPacketTypes,
  DIRECTION_FILTER_OPTIONS,
  entrySummary,
  filterPacketTypes,
  groupPacketTypes,
  type PacketTypesLoadState,
  STATE_FILTER_OPTIONS,
  type TypeDirectionFilter,
  type TypeStateFilter,
} from "./hiddenPacketTypesModel";

const packetTypesCache = new Map<string, PacketTypeInfo[]>();

/**
 * View-only hidden packet types for one Java version. Lists every protocol
 * packet type, supports built-in presets, and persists per-version lists in
 * `filters.json`; packets are never removed from the capture.
 */
export function HiddenPacketTypesCard() {
  const proxyVersion = useAppStore((state) => state.proxy.version);
  const settingsVersion = useAppStore((state) => state.settings.version);
  const catalog = useAppStore((state) => state.catalog);
  const packets = useAppStore((state) => state.packets);
  const hiddenPacketTypes = useAppStore((state) => state.hiddenPacketTypes);
  const setHiddenPacketTypes = useAppStore((state) => state.setHiddenPacketTypes);
  const applyHiddenPreset = useAppStore((state) => state.applyHiddenPreset);
  const pushToast = useAppStore((state) => state.pushToast);

  const activeVersion = proxyVersion ?? settingsVersion;
  const [version, setVersion] = useState(activeVersion);
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<TypeStateFilter>("all");
  const [directionFilter, setDirectionFilter] = useState<TypeDirectionFilter>("all");
  const [pending, setPending] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (activeVersion && catalog.versions.includes(activeVersion)) setVersion(activeVersion);
  }, [activeVersion, catalog.versions]);

  const [loadState, setLoadState] = useState<PacketTypesLoadState>(() => {
    const cached = packetTypesCache.get(version);
    return cached ? { status: "ready", types: cached } : { status: "loading", types: [] };
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: retryNonce intentionally retries a failed fetch
  useEffect(() => {
    const cached = packetTypesCache.get(version);
    if (cached) {
      setLoadState({ status: "ready", types: cached });
      return;
    }
    const seq = ++requestSeq.current;
    setLoadState({ status: "loading", types: [] });
    void action("getPacketTypes", { version }, { timeoutMs: 15_000 }).then((result) => {
      if (seq !== requestSeq.current) return;
      if (!result.ok) {
        setLoadState({ status: "error", types: [], error: result.error.message });
        return;
      }
      packetTypesCache.set(version, result.data.types);
      setLoadState({ status: "ready", types: result.data.types });
    });
  }, [version, retryNonce]);

  const hiddenEntries = hiddenPacketTypes[version] ?? [];
  const catalogTypes = loadState.types;
  const types = useMemo(
    () => augmentPacketTypesWithCapture(catalogTypes, packets, version),
    [catalogTypes, packets, version],
  );

  const capturedCounts = useMemo(
    () => countCapturedPacketTypes(packets, version),
    [packets, version],
  );

  const capturedHiddenCount = useMemo(
    () => countCapturedHiddenPackets(packets, version, hiddenPacketTypes),
    [packets, version, hiddenPacketTypes],
  );

  const filteredTypes = useMemo(
    () => filterPacketTypes(types, query, stateFilter, directionFilter),
    [types, query, stateFilter, directionFilter],
  );

  const groups = useMemo(() => groupPacketTypes(filteredTypes), [filteredTypes]);

  const versionOptions = useMemo(
    () =>
      [...catalog.versions].sort(compareVersionLabels).map((entry) => ({
        value: entry,
        label: `Java ${entry}`,
      })),
    [catalog.versions],
  );

  const handleToggle = async (type: PacketTypeInfo, hidden: boolean) => {
    if (pending) return;
    setPending(true);
    const nextEntries = toggleHiddenPacketType(hiddenEntries, type, hidden);
    await setHiddenPacketTypes(version, nextEntries);
    setPending(false);
  };

  const handleRemoveEntry = async (entry: HiddenPacketType) => {
    if (pending) return;
    setPending(true);
    const key = hiddenPacketTypeKey(entry);
    await setHiddenPacketTypes(
      version,
      hiddenEntries.filter((candidate) => hiddenPacketTypeKey(candidate) !== key),
    );
    setPending(false);
  };

  const handlePreset = async (preset: HiddenPresetId) => {
    if (pending) return;
    setPending(true);
    await applyHiddenPreset(version, preset);
    setPending(false);
  };

  const handleShowAll = async () => {
    if (pending || hiddenEntries.length === 0) return;
    setPending(true);
    const result = await setHiddenPacketTypes(version, []);
    setPending(false);
    if (result.ok) {
      pushToast({
        kind: "success",
        title: "Hidden packet types cleared",
        description: `Java ${version} packets are all visible in Monitor again.`,
      });
    }
  };

  return (
    <section aria-label="Hidden packet types" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        icon={EyeOff}
        tone="sky"
        title="Hidden packet types"
        badge={
          <span className="inline-flex h-6 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-dim">
            {formatCount(hiddenEntries.length)} hidden · Java {version}
          </span>
        }
        description={
          <>
            View-only: hidden packet types disappear from the Monitor list for this Java version,
            but their packets stay in the capture, Stats, saves, and resends. Use a saved
            rule&apos;s <span className="text-cream-dim">Exclude from capture</span> action or a
            state/direction detail level of Skip to omit packets before they are stored.
          </>
        }
        trailing={
          <FilterSelect
            id="hidden-types-version"
            value={version}
            options={versionOptions}
            onChange={setVersion}
            disabled={pending}
            aria-label="Version for hidden packet types"
            searchable
            searchPlaceholder="Search Java versions…"
            wrapperClassName="w-[150px]"
            className="h-8 font-mono text-[11.5px]"
          />
        }
      />

      <div className="flex flex-col gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {HIDDEN_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              variant="outline"
              size="sm"
              icon={<Sparkles className="size-3.5" aria-hidden="true" />}
              disabled={pending}
              title={preset.description}
              onClick={() => void handlePreset(preset.id)}
            >
              {preset.name}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
            disabled={pending || hiddenEntries.length === 0}
            title="Clear every hidden packet type for this version"
            onClick={() => void handleShowAll()}
          >
            Show all
          </Button>
          <span className="ml-auto font-mono text-[10.5px] tabular-nums text-cream-faint">
            {formatCount(capturedHiddenCount)} captured {capturedHiddenCount === 1 ? "row" : "rows"}{" "}
            hidden in this version
          </span>
        </div>

        {hiddenEntries.length > 0 ? (
          <div className="min-w-0">
            <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cream-faint">
              Hidden now ({formatCount(hiddenEntries.length)})
            </p>
            <ul className="flex max-h-[112px] flex-wrap gap-1.5 overflow-y-auto rounded-md border border-line/70 bg-surface-2/30 p-2">
              {hiddenEntries.map((entry) => {
                const key = hiddenPacketTypeKey(entry);
                return (
                  <li key={key} className="min-w-0">
                    <span className="inline-flex max-w-full items-center gap-1 rounded-[5px] border border-sky-400/25 bg-sky-400/[0.07] py-0.5 pl-1.5 pr-0.5 font-mono text-[10.5px] leading-tight text-sky-100/90">
                      <span className="truncate" title={entrySummary(entry)}>
                        {entrySummary(entry)}
                      </span>
                      <IconButton
                        label={`Unhide ${entry.name} (${entry.state} ${entry.direction})`}
                        title="Remove from hidden list"
                        size="xs"
                        icon={<X className="size-3" aria-hidden="true" />}
                        disabled={pending}
                        onClick={() => void handleRemoveEntry(entry)}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="overflow-hidden rounded-lg border border-line/80 bg-surface-2/30">
          <div className="flex flex-wrap items-center gap-2 border-b border-line/70 p-2.5">
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Filter packet types…"
              aria-label="Filter hidden packet types"
              wrapperClassName="min-w-[190px] flex-1"
              className="h-9 text-[12px]"
            />
            <FilterSelect
              id="hidden-state-filter"
              value={stateFilter}
              options={STATE_FILTER_OPTIONS}
              onChange={setStateFilter}
              aria-label="Filter hidden packet types by protocol state"
              wrapperClassName="w-[150px]"
              className="h-9 text-[12px]"
            />
            <FilterSelect
              id="hidden-direction-filter"
              value={directionFilter}
              options={DIRECTION_FILTER_OPTIONS}
              onChange={setDirectionFilter}
              aria-label="Filter hidden packet types by direction"
              wrapperClassName="w-[160px]"
              className="h-9 text-[12px]"
            />
            <span className="ml-auto inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-surface-2 px-2 font-mono text-[10.5px] tabular-nums text-cream-faint">
              {formatCount(filteredTypes.length)} of {formatCount(types.length)} types
            </span>
          </div>

          <HiddenPacketTypesList
            loadState={loadState}
            version={version}
            hiddenEntries={hiddenEntries}
            capturedCounts={capturedCounts}
            filteredTypes={filteredTypes}
            groups={groups}
            pending={pending}
            onRetry={() => setRetryNonce((value) => value + 1)}
            onToggle={(type, hidden) => void handleToggle(type, hidden)}
          />
        </div>
      </div>
    </section>
  );
}
