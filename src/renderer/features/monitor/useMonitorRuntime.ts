import { parseSearchQuery } from "@shared/search";
import { useEffect } from "react";
import { useAppStore } from "@/renderer/store/appStore";

const CONTENT_SEARCH_DEBOUNCE_MS = 150;
const FILTER_EVALUATION_DEBOUNCE_MS = 200;

function captureTrafficSignature(): string {
  const state = useAppStore.getState();
  const newest = state.packets[0];
  return `${state.captureGeneration}:${state.packets.length}:${newest?.id ?? 0}`;
}

/**
 * Keeps derived monitor data in sync with the store while the Monitor stage is
 * mounted: applies valid search queries (keeping the last valid one on errors),
 * debounces main-process content searches and saved-filter evaluations.
 *
 * Capture updates are polled on a trailing interval instead of resetting a
 * debounce timer for every packet batch, so busy live traffic cannot starve
 * content searches or filter evaluation.
 */
export function useMonitorRuntime(): void {
  const rawQuery = useAppStore((state) => state.monitorFilters.query);
  const monitorView = useAppStore((state) => state.monitorView);
  const appliedSearchQuery = useAppStore((state) => state.appliedSearchQuery);
  const filters = useAppStore((state) => state.filters);
  const syncSearchQuery = useAppStore((state) => state.syncSearchQuery);

  // Adopt valid query edits (invalid edits keep the last valid query applied).
  useEffect(() => {
    syncSearchQuery(rawQuery);
  }, [rawQuery, syncSearchQuery]);

  // Query edits restart this interval (debounce); packet batches do not.
  useEffect(() => {
    if (monitorView !== "packets") return;
    if (!parseSearchQuery(appliedSearchQuery).requiresContent) return;

    let lastSignature = "";
    let inFlight = false;
    const tick = () => {
      if (inFlight) return;
      const state = useAppStore.getState();
      const signature = captureTrafficSignature();
      if (signature === lastSignature) return;
      lastSignature = signature;
      inFlight = true;
      void state.searchContent(state.appliedSearchQuery).finally(() => {
        inFlight = false;
      });
    };

    const timer = window.setInterval(tick, CONTENT_SEARCH_DEBOUNCE_MS);
    return () => window.clearInterval(timer);
  }, [appliedSearchQuery, monitorView]);

  // Saved-filter evaluation (counts, highlight rules, ignored counters).
  useEffect(() => {
    if (
      monitorView === "stats" ||
      monitorView === "codecs" ||
      monitorView === "scripts" ||
      monitorView === "intercept"
    ) {
      return;
    }
    if (filters.length === 0 && monitorView !== "filters") return;

    let lastSignature = "";
    let inFlight = false;
    const tick = () => {
      if (inFlight) return;
      const signature = captureTrafficSignature();
      if (signature === lastSignature) return;
      lastSignature = signature;
      inFlight = true;
      void useAppStore
        .getState()
        .evaluateFilters()
        .finally(() => {
          inFlight = false;
        });
    };

    const timer = window.setInterval(tick, FILTER_EVALUATION_DEBOUNCE_MS);
    return () => window.clearInterval(timer);
  }, [filters, monitorView]);
}
