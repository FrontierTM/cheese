import type {
  CaptureDetailLevels,
  FilterProfile,
  FilterRule,
  HiddenPacketTypes,
} from "@shared/contracts/models";

export type FilterConfigPatch = {
  filters?: FilterRule[];
  hiddenPacketTypes?: HiddenPacketTypes;
  detailLevels?: CaptureDetailLevels;
  profiles?: FilterProfile[];
  activeProfileId?: string | null;
  /** Defaults to true for live filter/hidden/detail edits. */
  syncActiveProfile?: boolean;
};

export interface ConfigWriteFailure {
  code: string;
  title: string;
  message: string;
  hint?: string;
}

export const FILTER_SAVE_FAILURE: ConfigWriteFailure = {
  code: "filter_save_failed",
  title: "Could not save filters",
  message: "Cheese could not write your filters to app data.",
  hint: "Check that the app data folder is writable.",
};

export const PROFILE_SAVE_FAILURE: ConfigWriteFailure = {
  code: "profile_save_failed",
  title: "Could not save profile",
  message: "Cheese could not write your filter profiles to app data.",
  hint: "Check that the app data folder is writable, then try again.",
};

export const HIDDEN_SAVE_FAILURE: ConfigWriteFailure = {
  code: "hidden_save_failed",
  title: "Could not save hidden packet types",
  message: "Cheese could not write your hidden packet list to app data.",
  hint: "Check that the app data folder is writable, then try again.",
};

export const DETAIL_SAVE_FAILURE: ConfigWriteFailure = {
  code: "detail_save_failed",
  title: "Could not save detail levels",
  message: "Cheese could not write your capture detail levels to app data.",
  hint: "Check that the app data folder is writable, then try again.",
};
