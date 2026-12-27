import { isSafeExternalUrl } from "@/renderer/lib/platform/links";
import { action } from "@/renderer/lib/platform/rpc";
import type { AppStoreContext } from "@/renderer/store/appStoreRuntime";
import { MAX_VISIBLE_TOASTS } from "@/renderer/store/appStoreState";
import type { AppStoreActions, ToastItem } from "@/renderer/store/appStoreTypes";

type UiActionKey =
  | "setAddAccountOpen"
  | "pushToast"
  | "dismissToast"
  | "showError"
  | "dismissError"
  | "openExternal"
  | "handleProxyStateChanged"
  | "handleTransferRequested"
  | "handleTransferRequestResolved"
  | "handleMicrosoftAuthUpdated"
  | "handleErrorOccurred"
  | "handleLogError";

export function createUiSlice({
  get,
  set,
  runtime,
}: AppStoreContext): Pick<AppStoreActions, UiActionKey> {
  return {
    setAddAccountOpen: (open) => {
      set({ addAccountOpen: open });
    },

    pushToast: (input) => {
      const id = ++runtime.sequences.toast;
      const durationMs = input.durationMs ?? (input.kind === "error" ? 6500 : 4200);
      const toast: ToastItem = { ...input, id, durationMs };
      set((state) => ({
        toasts: [...state.toasts.slice(-(MAX_VISIBLE_TOASTS - 1)), toast],
      }));
      window.setTimeout(() => {
        get().dismissToast(id);
      }, durationMs);
    },

    dismissToast: (id) => {
      set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    },

    showError: (error) => {
      set((state) => {
        if (state.errorDialog.current === null) {
          return { errorDialog: { current: error, queue: [] } };
        }
        if (state.errorDialog.queue.length >= 12) return {};
        return {
          errorDialog: {
            current: state.errorDialog.current,
            queue: [...state.errorDialog.queue, error],
          },
        };
      });
    },

    dismissError: () => {
      set((state) => {
        const [next, ...rest] = state.errorDialog.queue;
        return { errorDialog: { current: next ?? null, queue: rest } };
      });
    },

    openExternal: async (url) => {
      if (!isSafeExternalUrl(url)) {
        runtime.reportErrorToast(
          "Blocked an unsafe link",
          "Cheese only opens secure https links in your browser.",
        );
        return false;
      }
      const result = await action("openExternal", { url }, { timeoutMs: 15_000 });
      if (!result.ok) {
        runtime.reportErrorToast("Couldn't open your browser", result.error.message);
        return false;
      }
      if (!result.data.opened) {
        runtime.reportErrorToast(
          "Couldn't open your browser",
          "The system didn't accept the link.",
        );
        return false;
      }
      return true;
    },

    handleProxyStateChanged: ({ proxy }) => {
      runtime.applyProxySnapshot(proxy);
    },

    handleTransferRequested: (request) => {
      set((state) =>
        state.transferRequests.some((entry) => entry.id === request.id)
          ? {}
          : { transferRequests: [...state.transferRequests, request] },
      );
    },

    handleTransferRequestResolved: ({ requestId }) => {
      set((state) => ({
        transferRequests: state.transferRequests.filter((request) => request.id !== requestId),
      }));
    },

    handleMicrosoftAuthUpdated: (payload) => {
      set((state) => ({
        microsoftAuthEvent: {
          seq: (state.microsoftAuthEvent?.seq ?? 0) + 1,
          payload,
        },
      }));
    },

    handleErrorOccurred: ({ error }) => {
      get().showError(error);
    },

    handleLogError: ({ message }) => {
      runtime.reportErrorToast("Couldn't write log file", message);
    },
  };
}
