import type { InterceptSnapshot } from "@shared/intercept";
import { action } from "@/renderer/lib/platform/rpc";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import type { AppStoreActions, AppStoreState } from "@/renderer/store/appStoreTypes";

type InterceptActionKey =
  | "setInterceptEnabled"
  | "saveInterceptRule"
  | "deleteInterceptRule"
  | "setInterceptRuleEnabled"
  | "loadInterceptedPacket"
  | "forwardInterceptPacket"
  | "dropInterceptPacket"
  | "selectInterceptPacket"
  | "handleInterceptChanged";

function withInterceptSnapshot(
  state: AppStoreState,
  snapshot: InterceptSnapshot,
): Pick<AppStoreState, "intercept" | "selectedInterceptId"> {
  const selectedStillHeld =
    state.selectedInterceptId !== null &&
    snapshot.queue.some((item) => item.id === state.selectedInterceptId);
  return {
    intercept: snapshot,
    selectedInterceptId: selectedStillHeld ? state.selectedInterceptId : null,
  };
}

export function createInterceptSlice({
  get,
  set,
}: AppStoreContext): Pick<AppStoreActions, InterceptActionKey> {
  const applySnapshot = (snapshot: InterceptSnapshot) => {
    set((state) => withInterceptSnapshot(state, snapshot));
  };

  return {
    setInterceptEnabled: async (enabled) => {
      const result = await action("setInterceptEnabled", { enabled }, { timeoutMs: 15_000 });
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    saveInterceptRule: async (rule, originalId) => {
      const result = await action("saveInterceptRule", { rule, originalId }, { timeoutMs: 15_000 });
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    deleteInterceptRule: async (id) => {
      const result = await action("deleteInterceptRule", { id }, { timeoutMs: 15_000 });
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    setInterceptRuleEnabled: async (id, enabled) => {
      const result = await action(
        "setInterceptRuleEnabled",
        { id, enabled },
        { timeoutMs: 15_000 },
      );
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    loadInterceptedPacket: (id) => action("getInterceptPacket", { id }, { timeoutMs: 15_000 }),

    forwardInterceptPacket: async (id, dataJson = null, unsafe = false) => {
      const result = await action(
        "forwardInterceptPacket",
        { id, dataJson, unsafe },
        { timeoutMs: 20_000 },
      );
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    dropInterceptPacket: async (id) => {
      const result = await action("dropInterceptPacket", { id }, { timeoutMs: 15_000 });
      if (result.ok) applySnapshot(result.data.snapshot);
      return result;
    },

    selectInterceptPacket: (id) => {
      if (id !== null && !get().intercept.queue.some((item) => item.id === id)) return;
      if (get().selectedInterceptId === id && (id === null || get().selectedPacketId === null)) {
        return;
      }
      set({ selectedInterceptId: id, selectedPacketId: null });
    },

    handleInterceptChanged: ({ snapshot }) => {
      set((state) => {
        const newlyPaused =
          snapshot.pausedId !== null && snapshot.pausedId !== state.intercept.pausedId;
        const next = withInterceptSnapshot(state, snapshot);
        // Jump to Monitor so the paused row is visible, but leave the Intercept
        // settings page alone so an in-progress rule edit is not discarded.
        if (
          newlyPaused &&
          state.view === "monitor" &&
          state.monitorView !== "packets" &&
          state.monitorView !== "intercept"
        ) {
          return { ...next, monitorView: "packets" };
        }
        return next;
      });
    },
  };
}
