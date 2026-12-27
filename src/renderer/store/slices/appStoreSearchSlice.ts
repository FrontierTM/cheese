import type { PacketSearchResult } from "@shared/contracts/models";
import { normalizeRecentSearches } from "@shared/filters/filters";
import { hasBlockingDiagnostics, parseSearchQuery } from "@shared/search";
import { action } from "@/renderer/lib/platform/rpc";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import { EMPTY_CONTENT_SEARCH, EMPTY_PACKET_MATCHES } from "@/renderer/store/appStoreState";
import type { AppStoreActions } from "@/renderer/store/appStoreTypes";

type SearchActionKey =
  | "setMonitorFilters"
  | "setFollowTail"
  | "syncSearchQuery"
  | "searchContent"
  | "loadPacketMatches"
  | "recordRecentSearch"
  | "clearRecentSearches";

export function createSearchSlice({
  get,
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, SearchActionKey> {
  return {
    setMonitorFilters: (patch) => {
      set((state) => ({ monitorFilters: { ...state.monitorFilters, ...patch } }));
    },

    setFollowTail: (followTail) => {
      if (get().followTail === followTail) return;
      set({ followTail });
    },

    syncSearchQuery: (raw) => {
      const parsed = parseSearchQuery(raw);
      // Invalid queries keep the last valid search applied (the toolbar shows the error).
      if (hasBlockingDiagnostics(parsed)) return;
      if (get().appliedSearchQuery === raw) return;
      runtime.sequences.contentSearch += 1;
      runtime.sequences.packetMatches += 1;
      set({
        appliedSearchQuery: raw,
        packetMatches: EMPTY_PACKET_MATCHES,
        contentSearch: parsed.requiresContent
          ? { query: raw.trim(), status: "searching", results: null, error: null }
          : EMPTY_CONTENT_SEARCH,
      });
    },

    searchContent: async (query) => {
      const trimmed = query.trim();
      const parsed = parseSearchQuery(trimmed);
      if (!parsed.requiresContent) {
        runtime.sequences.contentSearch += 1;
        const current = get().contentSearch;
        if (current.status !== "idle" || current.results !== null) {
          set({ contentSearch: EMPTY_CONTENT_SEARCH });
        }
        return;
      }
      if (get().appliedSearchQuery.trim() !== trimmed) return;
      const seq = ++runtime.sequences.contentSearch;
      const previous = get().contentSearch;
      set({
        contentSearch: {
          query: trimmed,
          status: "searching",
          results: previous.query === trimmed ? previous.results : null,
          error: null,
        },
      });
      const result = await action("searchPackets", { query: trimmed }, { timeoutMs: 20_000 });
      if (seq !== runtime.sequences.contentSearch) return;
      if (get().appliedSearchQuery.trim() !== trimmed) return;
      if (!result.ok) {
        set({
          contentSearch: { query: trimmed, status: "error", results: null, error: result.error },
        });
        return;
      }
      const results: Record<number, PacketSearchResult> = {};
      for (const match of result.data.matches) results[match.id] = match;
      set({ contentSearch: { query: trimmed, status: "ready", results, error: null } });
    },

    loadPacketMatches: async (packetId, query) => {
      const trimmed = query.trim();
      const key = `${packetId}\u0000${trimmed}`;
      const current = get().packetMatches;
      if (current.key === key && (current.status === "loading" || current.status === "ready")) {
        return;
      }
      const seq = ++runtime.sequences.packetMatches;
      set({ packetMatches: { key, status: "loading", data: null, error: null } });
      const result = await action(
        "getPacketMatches",
        { id: packetId, query: trimmed },
        { timeoutMs: 15_000 },
      );
      if (seq !== runtime.sequences.packetMatches) return;
      if (get().appliedSearchQuery.trim() !== trimmed) return;
      if (result.ok) {
        set({ packetMatches: { key, status: "ready", data: result.data, error: null } });
      } else {
        set({ packetMatches: { key, status: "error", data: null, error: result.error } });
      }
    },

    recordRecentSearch: (query) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      const current = get().recentSearches;
      const normalized = normalizeRecentSearches([trimmed, ...current]) ?? current;
      const unchanged =
        normalized.length === current.length &&
        normalized.every((entry, index) => entry === current[index]);
      if (unchanged) return;
      set({ recentSearches: normalized });
      void runtime.persistRecentSearches(normalized);
    },

    clearRecentSearches: () => {
      if (get().recentSearches.length === 0) return;
      set({ recentSearches: [] });
      void runtime.persistRecentSearches([]);
    },
  };
}
