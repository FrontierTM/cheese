import { useCallback, useRef, useState } from "react";
import { useMediaQuery } from "usehooks-ts";
import { CodecsView } from "@/renderer/features/codecs/CodecsView";
import { FiltersView } from "@/renderer/features/filters/FiltersView";
import { InterceptView } from "@/renderer/features/intercept/InterceptView";
import { InterceptDetailPanel } from "@/renderer/features/monitor/detail/InterceptDetailPanel";
import { PacketDetailPanel } from "@/renderer/features/monitor/detail/PacketDetailPanel";
import { EntitiesView } from "@/renderer/features/monitor/entities/EntitiesView";
import { PacketList } from "@/renderer/features/monitor/packets/PacketList";
import { MonitorToolbar } from "@/renderer/features/monitor/toolbar/MonitorToolbar";
import { ScriptsView } from "@/renderer/features/scripts/ScriptsView";
import { SettingsView } from "@/renderer/features/settings/SettingsView";
import { useElementWidth } from "@/renderer/lib/hooks/useElementWidth";
import {
  defaultMonitorListWidth,
  monitorSplitBounds,
  resolveMonitorListWidth,
} from "@/renderer/lib/monitor/monitorSplit";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";
import { MonitorNavbar } from "./MonitorNavbar";
import { MonitorSplitHandle } from "./MonitorSplitHandle";
import { StatsView } from "./stats/StatsView";
import { useMonitorRuntime } from "./useMonitorRuntime";

/**
 * Monitor stage: the navbar toggles between the packet workbench (resizable
 * packet list beside the detail panel, default 45/55), the traffic stats
 * dashboard, the entities page, filters, codecs, scripts, intercept settings,
 * and settings. Below 900px CSS
 * pixels the list and detail become a single column: the list, or the detail
 * of the selected packet with a back button.
 */
export function MonitorScreen() {
  useMonitorRuntime();
  const wide = useMediaQuery("(min-width: 900px)");
  const monitorView = useAppStore((state) => state.monitorView);
  const selectedPacketId = useAppStore((state) => state.selectedPacketId);
  const selectedInterceptId = useAppStore((state) => state.selectedInterceptId);
  const hasSelection = selectedPacketId !== null || selectedInterceptId !== null;
  const persistedWidth = useAppStore((state) => state.preferences.ui.monitorListWidth);
  const saveUiPreferences = useAppStore((state) => state.saveUiPreferences);

  const splitRef = useRef<HTMLDivElement | null>(null);
  const containerWidth = useElementWidth(splitRef, wide);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const commitSeq = useRef(0);

  const splitBounds = monitorSplitBounds(containerWidth);
  const listWidth =
    wide && containerWidth > 0
      ? resolveMonitorListWidth(previewWidth ?? persistedWidth, containerWidth)
      : null;

  const handlePreview = useCallback((width: number) => {
    setPreviewWidth(width);
  }, []);

  const handleCancel = useCallback(() => {
    setPreviewWidth(null);
  }, []);

  const handleCommit = useCallback(
    (width: number) => {
      setPreviewWidth(width);
      const seq = ++commitSeq.current;
      void saveUiPreferences({ monitorListWidth: width }).then(() => {
        if (seq === commitSeq.current) setPreviewWidth(null);
      });
    },
    [saveUiPreferences],
  );

  const handleReset = useCallback(() => {
    const seq = ++commitSeq.current;
    setPreviewWidth(containerWidth > 0 ? defaultMonitorListWidth(containerWidth) : null);
    void saveUiPreferences({ monitorListWidth: null }).then(() => {
      if (seq === commitSeq.current) setPreviewWidth(null);
    });
  }, [containerWidth, saveUiPreferences]);

  const showList = wide || !hasSelection;
  const showDetail = wide || hasSelection;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <MonitorNavbar />

      {monitorView === "stats" ? <StatsView /> : null}
      {monitorView === "entities" ? <EntitiesView /> : null}
      {monitorView === "filters" ? <FiltersView /> : null}
      {monitorView === "codecs" ? <CodecsView /> : null}
      {monitorView === "scripts" ? <ScriptsView /> : null}
      {monitorView === "intercept" ? <InterceptView /> : null}
      {monitorView === "settings" ? <SettingsView /> : null}
      {monitorView === "packets" ? (
        <div className="min-h-0 flex-1 p-3">
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-line bg-surface">
            <MonitorToolbar />

            <div ref={splitRef} className="flex min-h-0 flex-1">
              {showList ? (
                <div
                  id="monitor-list-panel"
                  className={cn(
                    "flex min-h-0 min-w-0 flex-col bg-ink",
                    wide ? "shrink-0" : "flex-1",
                    wide && listWidth === null && "w-[45%]",
                  )}
                  style={listWidth === null ? undefined : { width: listWidth }}
                >
                  <PacketList />
                </div>
              ) : null}

              {wide ? (
                <MonitorSplitHandle
                  width={listWidth ?? splitBounds.min}
                  containerWidth={containerWidth}
                  bounds={splitBounds}
                  onPreview={handlePreview}
                  onCommit={handleCommit}
                  onCancel={handleCancel}
                  onReset={handleReset}
                />
              ) : null}

              {showDetail ? (
                <div
                  id="monitor-detail-panel"
                  className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
                >
                  {selectedInterceptId !== null ? (
                    <InterceptDetailPanel stacked={!wide} />
                  ) : (
                    <PacketDetailPanel stacked={!wide} />
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
