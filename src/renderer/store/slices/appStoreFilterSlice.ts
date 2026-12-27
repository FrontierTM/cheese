import type { PacketTypeInfo } from "@shared/contracts/models";
import { sanitizeCaptureDetailLevels } from "@shared/filters/captureDetail";
import { sanitizeFilterProfilesState } from "@shared/filters/filterProfiles";
import {
  HIDDEN_PRESETS,
  hiddenPacketTypeCount,
  toggleHiddenPacketType,
} from "@shared/filters/hiddenPackets";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { action } from "@/renderer/lib/platform/rpc";
import { formatCount } from "@/renderer/lib/text/format";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import type { AppStoreActions } from "@/renderer/store/appStoreTypes";

type FilterActionKey =
  | "evaluateFilters"
  | "saveFilter"
  | "deleteFilter"
  | "setFilterEnabled"
  | "importFilters"
  | "seedFilterDraft"
  | "consumeFilterDraftSeed"
  | "setHiddenPacketTypes"
  | "applyHiddenPreset"
  | "clearHiddenPacketTypes"
  | "hidePacketType"
  | "setCaptureDetailLevels"
  | "createFilterProfile"
  | "duplicateFilterProfile"
  | "updateFilterProfile"
  | "deleteFilterProfile"
  | "activateFilterProfile"
  | "overwriteFilterProfile"
  | "importCodecs"
  | "saveCodec"
  | "deleteCodec"
  | "setCodecEnabled"
  | "handleFilterAlerts"
  | "handleFilterIgnored"
  | "handleFilterConfigReloaded"
  | "handleFilterConfigReloadError";

export function createFilterSlice({
  get,
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, FilterActionKey> {
  return {
    evaluateFilters: async () => {
      const seq = ++runtime.sequences.filterEval;
      const result = await action("evaluateFilters", {}, { timeoutMs: 20_000 });
      if (seq !== runtime.sequences.filterEval) return;
      if (!result.ok) return;
      set({ filterEvaluation: result.data });
    },

    saveFilter: async (id, input) => {
      const result =
        id === null
          ? await action("createFilter", { filter: input }, { timeoutMs: 15_000 })
          : await action("updateFilter", { id, filter: input }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          filters: result.data.filters,
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
        void get().evaluateFilters();
      }
      return result;
    },

    deleteFilter: async (id) => {
      const result = await action("deleteFilter", { id }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          filters: result.data.filters,
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
        void get().evaluateFilters();
      }
      return result;
    },

    setFilterEnabled: async (id, enabled) => {
      const result = await action("setFilterEnabled", { id, enabled }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't update filter", result.error.message);
        return false;
      }
      set({
        filters: result.data.filters,
        profiles: result.data.profiles,
        activeProfileId: result.data.activeProfileId,
      });
      void get().evaluateFilters();
      return true;
    },

    importFilters: async (rules, mode) => {
      const result = await action("importFilters", { rules, mode }, { timeoutMs: 20_000 });
      if (result.ok) {
        set({
          filters: result.data.filters,
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
        void get().evaluateFilters();
      }
      return result;
    },

    seedFilterDraft: (query) => {
      runtime.sequences.filterDraft += 1;
      set({
        filterDraftSeed: { query: query.trim(), nonce: runtime.sequences.filterDraft },
        monitorView: "filters",
      });
    },

    consumeFilterDraftSeed: () => {
      if (get().filterDraftSeed !== null) set({ filterDraftSeed: null });
    },

    setHiddenPacketTypes: async (version, entries) => {
      const result = await action(
        "setHiddenPacketTypes",
        { version, entries },
        { timeoutMs: 15_000 },
      );
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't update hidden packet types", result.error.message);
        return result;
      }
      set({
        hiddenPacketTypes: result.data.hiddenPacketTypes,
        profiles: result.data.profiles,
        activeProfileId: result.data.activeProfileId,
      });
      return result;
    },

    applyHiddenPreset: async (version, preset) => {
      const result = await action("applyHiddenPreset", { version, preset }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't apply hidden packet preset", result.error.message);
        return result;
      }
      set({
        hiddenPacketTypes: result.data.hiddenPacketTypes,
        profiles: result.data.profiles,
        activeProfileId: result.data.activeProfileId,
      });
      const meta = HIDDEN_PRESETS.find((entry) => entry.id === preset);
      const count = hiddenPacketTypeCount(result.data.hiddenPacketTypes, version);
      get().pushToast({
        kind: "success",
        title: preset === "all" ? "All packet types hidden" : `${meta?.name ?? "Preset"} applied`,
        description: `Java ${version} · ${formatCount(count)} ${count === 1 ? "type" : "types"} hidden · view-only`,
      });
      return result;
    },

    clearHiddenPacketTypes: async (versions) => {
      const result = await action("clearHiddenPacketTypes", versions ? { versions } : {}, {
        timeoutMs: 15_000,
      });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't clear hidden packet types", result.error.message);
        return result;
      }
      set({
        hiddenPacketTypes: result.data.hiddenPacketTypes,
        profiles: result.data.profiles,
        activeProfileId: result.data.activeProfileId,
      });
      get().pushToast({
        kind: "success",
        title: "Hidden packet types cleared",
        description: "All captured packets are visible in Monitor again.",
      });
      return result;
    },

    hidePacketType: (packet) =>
      runtime.enqueueHiddenMutation(async () => {
        const type: PacketTypeInfo = {
          name: payloadBasePacketName(packet.name),
          state: packet.state,
          direction: packet.direction,
          packetId: packet.packetId,
        };
        const current = get().hiddenPacketTypes[packet.version] ?? [];
        const next = toggleHiddenPacketType(current, type, true);
        const result = await get().setHiddenPacketTypes(packet.version, next);
        if (!result.ok) return false;
        get().pushToast({
          kind: "success",
          title: `Hidden ${type.name} packets`,
          description: "View-only · packets remain captured and counted in Stats",
        });
        return true;
      }),

    setCaptureDetailLevels: async (detailLevels) => {
      const result = await action(
        "setCaptureDetailLevels",
        { detailLevels },
        { timeoutMs: 15_000 },
      );
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't update capture detail levels", result.error.message);
        return result;
      }
      set({
        detailLevels: result.data.detailLevels,
        profiles: result.data.profiles,
        activeProfileId: result.data.activeProfileId,
      });
      return result;
    },

    createFilterProfile: async (input) => {
      const result = await action("createFilterProfile", { profile: input }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
      }
      return result;
    },

    duplicateFilterProfile: async (id) => {
      const result = await action("duplicateFilterProfile", { id }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
      }
      return result;
    },

    updateFilterProfile: async (id, input) => {
      const result = await action(
        "updateFilterProfile",
        { id, profile: input },
        { timeoutMs: 15_000 },
      );
      if (result.ok) {
        set({
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
      }
      return result;
    },

    deleteFilterProfile: async (id) => {
      const result = await action("deleteFilterProfile", { id }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
      }
      return result;
    },

    activateFilterProfile: async (id) => {
      const result = await action("activateFilterProfile", { id }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          filters: result.data.filters,
          hiddenPacketTypes: result.data.hiddenPacketTypes,
          detailLevels: result.data.detailLevels,
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
        void get().evaluateFilters();
      }
      return result;
    },

    overwriteFilterProfile: async (id) => {
      const result = await action("overwriteFilterProfile", { id }, { timeoutMs: 15_000 });
      if (result.ok) {
        set({
          profiles: result.data.profiles,
          activeProfileId: result.data.activeProfileId,
        });
      }
      return result;
    },

    importCodecs: async (manifest, mode) => {
      const result = await action("importCodecs", { manifest, mode }, { timeoutMs: 20_000 });
      if (result.ok) set({ codecs: result.data.codecs });
      return result;
    },

    saveCodec: async (codec, originalId) => {
      const result = await action("saveCodec", { codec, originalId }, { timeoutMs: 15_000 });
      if (result.ok) set({ codecs: result.data.codecs });
      return result;
    },

    deleteCodec: async (id) => {
      const result = await action("deleteCodec", { id }, { timeoutMs: 15_000 });
      if (result.ok) set({ codecs: result.data.codecs });
      return result;
    },

    setCodecEnabled: async (id, enabled) => {
      const result = await action("setCodecEnabled", { id, enabled }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't update codec", result.error.message);
        return false;
      }
      set({ codecs: result.data.codecs });
      return true;
    },

    handleFilterAlerts: ({ alerts }) => {
      for (const alert of alerts) {
        get().pushToast({
          kind: "info",
          title: `Filter “${alert.name}” matched ${formatCount(alert.count)} ${alert.count === 1 ? "packet" : "packets"}`,
          description: alert.samples.length > 0 ? alert.samples.join(" · ") : undefined,
        });
      }
    },

    handleFilterIgnored: ({ ignoredPackets, ignoredBytes, skippedPackets, skippedBytes }) => {
      set((state) => ({
        filterEvaluation: {
          ...state.filterEvaluation,
          ignoredPackets,
          ignoredBytes,
          skippedPackets,
          skippedBytes,
        },
      }));
    },

    handleFilterConfigReloaded: (payload) => {
      const versions = get().catalog.versions;
      const profiles = sanitizeFilterProfilesState(payload.profiles, versions);
      const activeProfileId =
        typeof payload.activeProfileId === "string" &&
        profiles.some((profile) => profile.id === payload.activeProfileId)
          ? payload.activeProfileId
          : null;
      set({
        filters: payload.filters,
        recentSearches: payload.recentSearches,
        hiddenPacketTypes: payload.hiddenPacketTypes,
        detailLevels: sanitizeCaptureDetailLevels(payload.detailLevels),
        profiles,
        activeProfileId,
      });
      void get().evaluateFilters();
      get().pushToast({
        kind: "info",
        title: "Filter config reloaded",
        description: "Changes from filters.json were applied.",
      });
    },

    handleFilterConfigReloadError: ({ message }) => {
      runtime.reportErrorToast("Couldn't reload filters.json", message);
    },
  };
}
