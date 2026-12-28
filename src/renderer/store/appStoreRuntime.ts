import type { Bootstrap, ProxyState } from "@shared/contracts/models";
import { action } from "@/renderer/lib/platform/rpc";
import { buildBootstrapState } from "./appStoreState";
import type { AppStoreGet, AppStoreSet } from "./appStoreTypes";
import { PacketPreviewQueue } from "./packetPreviewQueue";
import { SettingsSyncCoordinator } from "./settingsSync";

export interface AppStoreSequences {
  contentSearch: number;
  packetMatches: number;
  filterEval: number;
  recentSave: number;
  filterDraft: number;
  toast: number;
}

export interface AppStoreRuntime {
  sequences: AppStoreSequences;
  previewQueue: PacketPreviewQueue;
  settingsSync: SettingsSyncCoordinator;
  enqueuePreferenceWrite: <T>(task: () => Promise<T>) => Promise<T>;
  enqueueHiddenMutation: <T>(task: () => Promise<T>) => Promise<T>;
  applyBootstrap: (data: Bootstrap) => void;
  applyProxySnapshot: (proxy: ProxyState) => void;
  reportErrorToast: (title: string, description: string) => void;
  persistRecentSearches: (recents: string[]) => Promise<void>;
}

export interface AppStoreContext {
  get: AppStoreGet;
  set: AppStoreSet;
  runtime: AppStoreRuntime;
}

function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export function createAppStoreRuntime(set: AppStoreSet, get: AppStoreGet): AppStoreRuntime {
  const sequences: AppStoreSequences = {
    contentSearch: 0,
    packetMatches: 0,
    filterEval: 0,
    recentSave: 0,
    filterDraft: 0,
    toast: 0,
  };

  /* Serialize preference writes so splitter drags and Settings edits cannot clobber each other. */
  const enqueuePreferenceWrite = createSerialQueue();
  /* Serialize hidden-type mutations so rapid toggles/presets apply in order. */
  const enqueueHiddenMutation = createSerialQueue();

  const previewQueue = new PacketPreviewQueue({
    getState: () => {
      const { packets, packetPreviews } = get();
      return { packets, packetPreviews };
    },
    fetchPreviews: (ids) => action("getPacketPreviews", { ids }, { timeoutMs: 10_000 }),
    applyPreviews: (previews) => {
      set((state) => {
        const packetPreviews = { ...state.packetPreviews };
        for (const preview of previews) {
          packetPreviews[preview.id] = preview.dataPreview;
        }
        return { packetPreviews };
      });
    },
  });

  const settingsSync = new SettingsSyncCoordinator({
    getState: () => {
      const { bootStatus, settings, accounts, catalog, settingsSync: sync } = get();
      return { bootStatus, settings, accounts, catalog, settingsSync: sync };
    },
    setState: (patch) => set(patch),
    saveSettings: (settings) => action("updateSettings", { settings }),
  });

  const applyProxySnapshot = (proxy: ProxyState): void => {
    set((state) => {
      let view = state.view;
      let monitorView = state.monitorView;
      if (proxy.status === "listening") {
        view = "monitor";
      } else {
        if (state.view === "monitor") view = "home";
        // Leaving Monitor drops the Stats/Filters sub-views so the next session opens on packets.
        monitorView = "packets";
      }
      return {
        proxy,
        view,
        monitorView,
        ...(proxy.status === "listening"
          ? {}
          : { transferRequests: [], selectedInterceptId: null }),
      };
    });
  };

  const reportErrorToast = (title: string, description: string): void => {
    get().pushToast({ kind: "error", title, description });
  };

  const persistRecentSearches = async (recents: string[]): Promise<void> => {
    const seq = ++sequences.recentSave;
    const result = await action("saveRecentSearches", { recents }, { timeoutMs: 10_000 });
    if (seq !== sequences.recentSave) return;
    if (result.ok) set({ recentSearches: result.data.recentSearches });
  };

  const applyBootstrap = (data: Bootstrap): void => {
    sequences.contentSearch += 1;
    sequences.packetMatches += 1;
    sequences.filterEval += 1;
    previewQueue.reset();
    const next = buildBootstrapState(data);
    settingsSync.adoptSaved(next.settings);
    set(next);
  };

  return {
    sequences,
    previewQueue,
    settingsSync,
    enqueuePreferenceWrite,
    enqueueHiddenMutation,
    applyBootstrap,
    applyProxySnapshot,
    reportErrorToast,
    persistRecentSearches,
  };
}
