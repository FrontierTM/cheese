import type {
  ActionResult,
  CaptureDetailLevels,
  FilterConfigSnapshot,
  FilterProfile,
} from "@shared/contracts/models";
import { readCaptureDetailLevels } from "@shared/filters/captureDetail";
import { fail, ok } from "@/main/actionResult";
import {
  type ConfigWriteFailure,
  DETAIL_SAVE_FAILURE,
  type FilterConfigPatch,
} from "@/main/filters/filterServiceTypes";

export interface CaptureDetailLevelsControllerOptions {
  commit: (
    patch: FilterConfigPatch,
    failure: ConfigWriteFailure,
  ) => ActionResult<FilterConfigSnapshot>;
}

/** Validation and persistence for per-state/direction capture detail levels. */
export class CaptureDetailLevelsController {
  constructor(private readonly options: CaptureDetailLevelsControllerOptions) {}

  setCaptureDetailLevels(detailLevels: unknown): ActionResult<{
    detailLevels: CaptureDetailLevels;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    const normalized = readCaptureDetailLevels(detailLevels);
    if (!normalized) {
      return fail(
        "invalid_detail_levels",
        "Invalid capture detail levels",
        "Choose Full detail, Metadata only, or Skip capture for each state and direction.",
      );
    }
    const committed = this.options.commit({ detailLevels: normalized }, DETAIL_SAVE_FAILURE);
    if (!committed.ok) return committed;
    return ok({
      detailLevels: committed.data.detailLevels,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }
}
