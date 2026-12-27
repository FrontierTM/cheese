import type { PacketDetail, PacketSummary } from "@shared/contracts/models";
import { mergeIncomingPackets, normalizePackets } from "@/renderer/lib/packets/packets";
import { action } from "@/renderer/lib/platform/rpc";
import { formatCount } from "@/renderer/lib/text/format";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import {
  EMPTY_CONTENT_SEARCH,
  EMPTY_FILTER_EVALUATION,
  EMPTY_PACKET_MATCHES,
} from "@/renderer/store/appStoreState";
import type { AppStoreActions, DetailLoadState } from "@/renderer/store/appStoreTypes";

type CaptureActionKey =
  | "selectPacket"
  | "loadPacketDetail"
  | "ensurePacketPreviews"
  | "deletePacket"
  | "clearPackets"
  | "savePacket"
  | "exportCapture"
  | "pickCaptureFile"
  | "pickExportDirectory"
  | "writeExportFile"
  | "importCapture"
  | "resendPacket"
  | "handlePacketsAdded"
  | "handlePacketsRemoved";

export function createCaptureSlice({
  get,
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, CaptureActionKey> {
  return {
    selectPacket: (id) => {
      if (id !== null && !get().packets.some((packet) => packet.id === id)) return;
      if (get().selectedPacketId === id) return;
      set({ selectedPacketId: id });

      if (id !== null) {
        const state = get();
        if (!state.detailCache[id] && !state.detailLoads[id]) {
          void get().loadPacketDetail(id);
        }
      }
    },

    loadPacketDetail: async (id, force = false) => {
      const state = get();
      if (!force && (state.detailCache[id] || state.detailLoads[id]?.status === "loading")) {
        return;
      }

      set((current) => ({
        detailLoads: { ...current.detailLoads, [id]: { status: "loading" } },
      }));

      const result = await action("getPacketDetail", { id }, { timeoutMs: 15_000 });

      if (result.ok) {
        const detail = result.data.detail;
        if (detail === null) {
          // The packet vanished (deleted or cleared) before it could be read.
          set((current) => {
            const detailLoads = { ...current.detailLoads };
            delete detailLoads[id];
            const detailCache = { ...current.detailCache };
            delete detailCache[id];
            return {
              packets: current.packets.filter((packet) => packet.id !== id),
              selectedPacketId: current.selectedPacketId === id ? null : current.selectedPacketId,
              detailLoads,
              detailCache,
            };
          });
        } else {
          let refreshInvalidPreview = false;
          set((current) => {
            const detailLoads = { ...current.detailLoads };
            delete detailLoads[id];
            // Drop the response if the packet was removed while it was loading.
            if (!current.packets.some((packet) => packet.id === id)) {
              return { detailLoads };
            }
            if (detail.validation?.validity === "invalid") {
              refreshInvalidPreview = true;
              const packetPreviews = { ...current.packetPreviews };
              delete packetPreviews[id];
              return {
                detailCache: { ...current.detailCache, [id]: detail },
                detailLoads,
                packetPreviews,
              };
            }
            return {
              detailCache: { ...current.detailCache, [id]: detail },
              detailLoads,
            };
          });
          if (refreshInvalidPreview) {
            runtime.previewQueue.forget([id]);
            get().ensurePacketPreviews([id]);
          }
        }
        return;
      }

      set((current) => ({
        detailLoads: {
          ...current.detailLoads,
          [id]: { status: "error", error: result.error },
        },
      }));
    },

    ensurePacketPreviews: (ids) => {
      runtime.previewQueue.request(ids);
    },

    deletePacket: async (id) => {
      const result = await action("deletePacket", { id }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't delete packet", result.error.message);
        return;
      }

      runtime.previewQueue.forget([id]);
      set((current) => {
        const detailCache = { ...current.detailCache };
        delete detailCache[id];
        const detailLoads = { ...current.detailLoads };
        delete detailLoads[id];
        const packetPreviews = { ...current.packetPreviews };
        delete packetPreviews[id];
        return {
          packets: current.packets.filter((packet) => packet.id !== id),
          selectedPacketId: current.selectedPacketId === id ? null : current.selectedPacketId,
          detailCache,
          detailLoads,
          packetPreviews,
        };
      });

      if (result.data.deleted) {
        get().pushToast({ kind: "success", title: "Packet deleted" });
      }
    },

    clearPackets: async () => {
      const result = await action("clearPackets", {}, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't clear packets", result.error.message);
        return false;
      }

      const cleared = result.data.cleared;
      runtime.sequences.contentSearch += 1;
      runtime.sequences.packetMatches += 1;
      runtime.previewQueue.reset();
      set((state) => ({
        packets: [],
        selectedPacketId: null,
        detailCache: {},
        detailLoads: {},
        packetPreviews: {},
        contentSearch: EMPTY_CONTENT_SEARCH,
        packetMatches: EMPTY_PACKET_MATCHES,
        filterEvaluation: {
          ...state.filterEvaluation,
          ignoredPackets: 0,
          ignoredBytes: 0,
          skippedPackets: 0,
          skippedBytes: 0,
        },
      }));
      get().pushToast({
        kind: "success",
        title: `Cleared ${cleared} ${cleared === 1 ? "packet" : "packets"}`,
      });
      return true;
    },

    savePacket: async (id, directory) => {
      const result = await action(
        "savePacket",
        { id, ...(directory ? { directory } : {}) },
        { timeoutMs: 20_000 },
      );
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't save packet", result.error.message);
        return result;
      }
      get().pushToast({
        kind: "success",
        title: `Saved to ${result.data.path}`,
      });
      return result;
    },

    exportCapture: async (input) => {
      const result = await action("exportCapture", input, { timeoutMs: 120_000 });
      if (!result.ok) {
        runtime.reportErrorToast(
          input.format === "mcpr" ? "Couldn't export replay" : "Couldn't export capture",
          result.error.message,
        );
        return result;
      }
      const data = result.data;
      if (data.format === "cheese") {
        get().pushToast({
          kind: "success",
          title: `Saved to ${data.path}`,
          description: `${formatCount(data.packetCount)} ${data.packetCount === 1 ? "packet" : "packets"} · ${data.sessionCount} ${data.sessionCount === 1 ? "session" : "sessions"} · ${formatCount(data.sizeBytes)} bytes`,
        });
      } else {
        const omitted = data.omittedPackets ?? 0;
        get().pushToast({
          kind: "success",
          title: `Saved ReplayMod replay to ${data.path}`,
          description: `${formatCount(data.packetCount)} clientbound ${data.packetCount === 1 ? "packet" : "packets"} · Java ${data.version ?? "?"}${omitted > 0 ? ` · ${formatCount(omitted)} omitted` : ""}`,
        });
      }
      return result;
    },

    pickCaptureFile: async () => {
      return action("pickCaptureFile", {}, { timeoutMs: 60_000 });
    },

    pickExportDirectory: async (startingFolder) => {
      return action("pickExportDirectory", startingFolder ? { startingFolder } : {}, {
        timeoutMs: 60_000,
      });
    },

    writeExportFile: async (input) => {
      return action("writeExportFile", input, { timeoutMs: 60_000 });
    },

    importCapture: async (input) => {
      const result = await action("importCapture", input, { timeoutMs: 120_000 });
      if (!result.ok) return result;
      const data = result.data;
      runtime.sequences.contentSearch += 1;
      runtime.sequences.packetMatches += 1;
      runtime.previewQueue.reset();
      set((state) => ({
        view: "monitor",
        monitorView: "packets",
        packets: normalizePackets(data.packets),
        captureGeneration: data.captureGeneration,
        selectedPacketId: null,
        detailCache: {},
        detailLoads: {},
        packetPreviews: {},
        packetMatches: EMPTY_PACKET_MATCHES,
        contentSearch: EMPTY_CONTENT_SEARCH,
        filterEvaluation:
          data.mode === "replace" ? { ...EMPTY_FILTER_EVALUATION } : state.filterEvaluation,
      }));
      void get().evaluateFilters();
      return result;
    },

    resendPacket: async (id) => {
      const packet = get().packets.find((entry) => entry.id === id);
      const result = await action("resendPacket", { id }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't resend packet", result.error.message);
        return;
      }
      const recipient = packet?.direction === "incoming" ? "client" : "server";
      get().pushToast({
        kind: "success",
        title: `Packet resent to ${recipient}`,
        description: packet ? `${packet.name} · session ${packet.sessionId}` : undefined,
      });
    },

    handlePacketsAdded: ({ generation, packets }) => {
      const state = get();
      const merged = mergeIncomingPackets(
        state.packets,
        state.captureGeneration,
        packets,
        generation,
      );
      if (!merged.reset && merged.packets === state.packets) return;

      if (merged.reset) {
        runtime.sequences.contentSearch += 1;
        runtime.sequences.packetMatches += 1;
        runtime.previewQueue.reset();
        set({
          packets: merged.packets,
          captureGeneration: merged.generation,
          selectedPacketId: null,
          detailCache: {},
          detailLoads: {},
          packetPreviews: {},
          contentSearch: EMPTY_CONTENT_SEARCH,
          packetMatches: EMPTY_PACKET_MATCHES,
        });
      } else {
        set({ packets: merged.packets, captureGeneration: merged.generation });
      }
    },

    handlePacketsRemoved: ({ generation, ids, reason }) => {
      const state = get();
      if (generation < state.captureGeneration) return;

      const removedIds = new Set(ids);
      let nextPackets: PacketSummary[];
      let wipe = false;

      if (generation > state.captureGeneration) {
        // Newer capture epoch (clear bumps the generation): prior packets are stale.
        nextPackets = [];
        wipe = true;
      } else if (reason === "cleared") {
        nextPackets = [];
        wipe = true;
      } else {
        nextPackets = state.packets.filter((packet) => !removedIds.has(packet.id));
      }

      const selectedSurvives =
        state.selectedPacketId !== null &&
        nextPackets.some((packet) => packet.id === state.selectedPacketId);

      let detailCache: Record<number, PacketDetail>;
      let detailLoads: Record<number, DetailLoadState>;
      let packetPreviews: Record<number, string>;
      if (wipe) {
        detailCache = {};
        detailLoads = {};
        packetPreviews = {};
      } else {
        detailCache = { ...state.detailCache };
        detailLoads = { ...state.detailLoads };
        packetPreviews = { ...state.packetPreviews };
        for (const id of removedIds) {
          delete detailCache[id];
          delete detailLoads[id];
          delete packetPreviews[id];
        }
      }

      if (wipe) {
        runtime.sequences.contentSearch += 1;
        runtime.sequences.packetMatches += 1;
        runtime.previewQueue.reset();
      } else {
        runtime.previewQueue.forget(removedIds);
      }

      set({
        packets: nextPackets,
        captureGeneration: generation,
        selectedPacketId: selectedSurvives ? state.selectedPacketId : null,
        detailCache,
        detailLoads,
        packetPreviews,
        ...(wipe
          ? {
              contentSearch: EMPTY_CONTENT_SEARCH,
              packetMatches: EMPTY_PACKET_MATCHES,
              filterEvaluation: {
                ...state.filterEvaluation,
                ignoredPackets: 0,
                ignoredBytes: 0,
                skippedPackets: 0,
                skippedBytes: 0,
              },
            }
          : {}),
      });
    },
  };
}
