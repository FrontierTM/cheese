import { create } from "zustand";
import { createActivitySlice } from "@/renderer/store/slices/appStoreActivitySlice";
import { createCaptureSlice } from "@/renderer/store/slices/appStoreCaptureSlice";
import { createFilterSlice } from "@/renderer/store/slices/appStoreFilterSlice";
import { createInterceptSlice } from "@/renderer/store/slices/appStoreInterceptSlice";
import { createScriptSlice } from "@/renderer/store/slices/appStoreScriptSlice";
import { createSearchSlice } from "@/renderer/store/slices/appStoreSearchSlice";
import { createSessionSlice } from "@/renderer/store/slices/appStoreSessionSlice";
import { createUiSlice } from "@/renderer/store/slices/appStoreUiSlice";
import { createAppStoreRuntime } from "./appStoreRuntime";
import { createInitialAppState } from "./appStoreState";
import type { AppStore } from "./appStoreTypes";

export type {
  AppStore,
  AppStoreActions,
  AppStoreGet,
  AppStoreSet,
  AppStoreState,
  AppView,
  BootStatus,
  ContentSearchState,
  ContentSearchStatus,
  DetailLoadState,
  ErrorDialogState,
  FilterDraftSeed,
  MicrosoftAuthEvent,
  MonitorView,
  OpenInMonitorOptions,
  PacketMatchesState,
  PacketMatchesStatus,
  ToastInput,
  ToastItem,
  ToastKind,
} from "./appStoreTypes";
export type { SettingsSync } from "./settingsSync";

export const useAppStore = create<AppStore>()((set, get) => {
  const runtime = createAppStoreRuntime(set, get);
  const context = { get, set, runtime };
  return {
    ...createInitialAppState(),
    ...createSessionSlice(context),
    ...createCaptureSlice(context),
    ...createSearchSlice(context),
    ...createFilterSlice(context),
    ...createScriptSlice(context),
    ...createInterceptSlice(context),
    ...createActivitySlice(context),
    ...createUiSlice(context),
  };
});
