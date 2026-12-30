import type { AppError } from "@shared/contracts/models";
import { sanitizeLogStatus } from "@shared/settings/logging";
import { sanitizeMcpStatus } from "@shared/settings/mcp";
import { sanitizeUiPreferences } from "@shared/settings/uiPreferences";
import { action, RpcTransportError, request } from "@/renderer/lib/platform/rpc";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import { normalizePreferences } from "@/renderer/store/appStoreState";
import type { AppStoreActions } from "@/renderer/store/appStoreTypes";

function bootstrapFailure(error: unknown): AppError {
  if (error instanceof RpcTransportError) return error.appError;
  return {
    code: "bootstrap_failed",
    title: "Cheese couldn't start",
    message: error instanceof Error ? error.message : String(error),
    hint: "Try again, or restart Cheese if the problem continues.",
  };
}

type SessionActionKey =
  | "bootstrap"
  | "setDraft"
  | "selectAccount"
  | "applyAccountAdded"
  | "deleteAccount"
  | "startListening"
  | "updatePreferences"
  | "saveUiPreferences"
  | "respondTransfer"
  | "applyProxy"
  | "setView"
  | "setMonitorView"
  | "openInMonitor"
  | "openCaptureTransfer"
  | "closeCaptureTransfer"
  | "openLiveView";

let bootstrapInFlight = false;

export function createSessionSlice({
  get,
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, SessionActionKey> {
  return {
    bootstrap: async () => {
      if (bootstrapInFlight) return;
      bootstrapInFlight = true;
      set({ bootStatus: "loading", bootError: null });

      try {
        const data = await request("getBootstrap", {}, { timeoutMs: 30_000 });
        runtime.applyBootstrap(data);
      } catch (error) {
        set({ bootStatus: "error", bootError: bootstrapFailure(error) });
      } finally {
        bootstrapInFlight = false;
      }
    },

    setDraft: (patch) => {
      set((state) => ({ settings: { ...state.settings, ...patch } }));
      runtime.settingsSync.schedule();
    },

    selectAccount: (id) => {
      const exists = get().accounts.some((account) => account.id === id);
      if (!exists) return;
      get().setDraft({ selectedAccountId: id });
    },

    applyAccountAdded: (account, settings) => {
      set((state) => ({
        accounts: [...state.accounts.filter((entry) => entry.id !== account.id), account],
      }));
      runtime.settingsSync.reconcileAfterAccounts({
        value: settings.selectedAccountId ?? account.id,
      });
    },

    deleteAccount: async (id) => {
      const result = await action("deleteAccount", { id }, { timeoutMs: 20_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't remove account", result.error.message);
        return false;
      }

      set((state) => ({
        accounts: state.accounts.filter((account) => account.id !== id),
      }));
      runtime.settingsSync.reconcileAfterAccounts();
      get().pushToast({ kind: "success", title: "Account removed" });
      return true;
    },

    startListening: async (settings) => {
      const result = await action("startListening", { settings }, { timeoutMs: 20_000 });
      if (result.ok) {
        runtime.settingsSync.adoptSaved(settings);
        set({
          proxy: result.data.proxy,
          view: "monitor",
          monitorView: "packets",
          settingsSync: { status: "saved" },
        });
      }
      return result;
    },

    updatePreferences: (update) =>
      runtime.enqueuePreferenceWrite(async () => {
        const next = update(get().preferences);
        const result = await action(
          "updatePreferences",
          { preferences: next },
          { timeoutMs: 15_000 },
        );
        if (result.ok) {
          set({
            preferences: normalizePreferences(result.data.preferences),
            logStatus: sanitizeLogStatus(result.data.logStatus),
            mcpStatus: sanitizeMcpStatus(result.data.mcpStatus),
          });
        }
        return result;
      }),

    saveUiPreferences: (patch) =>
      runtime.enqueuePreferenceWrite(async () => {
        const current = get().preferences;
        const ui = sanitizeUiPreferences({ ...current.ui, ...patch });
        if (ui.scale === current.ui.scale && ui.monitorListWidth === current.ui.monitorListWidth) {
          return true;
        }
        const result = await action(
          "updatePreferences",
          { preferences: { ...current, ui } },
          { timeoutMs: 15_000 },
        );
        if (!result.ok) {
          runtime.reportErrorToast("Couldn't save interface settings", result.error.message);
          return false;
        }
        set({
          preferences: normalizePreferences(result.data.preferences),
          logStatus: sanitizeLogStatus(result.data.logStatus),
          mcpStatus: sanitizeMcpStatus(result.data.mcpStatus),
        });
        return true;
      }),

    respondTransfer: async (requestId, decision) => {
      const result = await action(
        "respondTransfer",
        { requestId, decision },
        { timeoutMs: 15_000 },
      );
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't answer transfer request", result.error.message);
        if (
          result.error.code === "transfer_request_expired" ||
          result.error.code === "invalid_transfer"
        ) {
          set((state) => ({
            transferRequests: state.transferRequests.filter((request) => request.id !== requestId),
          }));
        }
        return false;
      }
      set((state) => ({
        preferences: result.data.preferences,
        transferRequests:
          decision === "always_allow"
            ? []
            : state.transferRequests.filter((request) => request.id !== requestId),
      }));
      return true;
    },

    applyProxy: (proxy) => {
      runtime.applyProxySnapshot(proxy);
    },

    setView: (view) => {
      if (get().view === view) return;
      set({ view });
    },

    setMonitorView: (view) => {
      if (get().monitorView === view) return;
      set({ monitorView: view });
    },

    openInMonitor: ({ filters, packetId }) => {
      const targetId =
        packetId !== null && get().packets.some((packet) => packet.id === packetId)
          ? packetId
          : null;
      set((state) => ({
        monitorView: "packets",
        monitorFilters: filters ? { ...state.monitorFilters, ...filters } : state.monitorFilters,
        selectedPacketId: targetId,
        selectedInterceptId: null,
      }));

      if (targetId !== null) {
        const state = get();
        if (!state.detailCache[targetId] && !state.detailLoads[targetId]) {
          void state.loadPacketDetail(targetId);
        }
      }
    },

    openCaptureTransfer: (tab) => {
      set({ captureTransferTab: tab });
    },

    closeCaptureTransfer: () => {
      if (get().captureTransferTab !== null) set({ captureTransferTab: null });
    },

    openLiveView: async () => {
      const result = await action("openLiveView", {}, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't open live view", result.error.message);
        return false;
      }
      return true;
    },
  };
}
