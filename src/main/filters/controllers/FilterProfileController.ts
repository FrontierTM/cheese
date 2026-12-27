import { randomUUID } from "node:crypto";
import type {
  ActionResult,
  AppError,
  CaptureDetailLevels,
  FilterConfigSnapshot,
  FilterProfile,
  FilterProfileInput,
  FilterRule,
  HiddenPacketTypes,
} from "@shared/contracts/models";
import {
  MAX_FILTER_PROFILES,
  readFilterProfileInput,
  uniqueProfileName,
  validateFilterProfileInput,
} from "@shared/filters/filterProfiles";
import { fail, ok } from "@/main/actionResult";
import {
  type ConfigWriteFailure,
  type FilterConfigPatch,
  PROFILE_SAVE_FAILURE,
} from "@/main/filters/filterServiceTypes";

export interface FilterProfileControllerOptions {
  getProfiles: () => FilterProfile[];
  getActiveProfileId: () => string | null;
  getActiveConfig: () => {
    filters: FilterRule[];
    hiddenPacketTypes: HiddenPacketTypes;
    detailLevels: CaptureDetailLevels;
  };
  now: () => number;
  commit: (
    patch: FilterConfigPatch,
    failure: ConfigWriteFailure,
  ) => ActionResult<FilterConfigSnapshot>;
}

/** Named filter profile CRUD: validates inputs and commits through FilterService. */
export class FilterProfileController {
  constructor(private readonly options: FilterProfileControllerOptions) {}

  private validateProfileInput(
    input: unknown,
    currentId?: string,
  ): { ok: true; value: FilterProfileInput } | { ok: false; error: AppError } {
    const parsed = readFilterProfileInput(input);
    if (!parsed) {
      return {
        ok: false,
        error: {
          code: "invalid_profile",
          title: "Invalid profile",
          message: "The profile payload is malformed.",
        },
      };
    }
    const errors = validateFilterProfileInput(parsed, this.options.getProfiles(), currentId);
    const message = Object.values(errors).find(Boolean);
    if (message) {
      return {
        ok: false,
        error: { code: "invalid_profile", title: "Check the profile", message },
      };
    }
    return { ok: true, value: parsed };
  }

  private commitProfileUpdate(
    profiles: readonly FilterProfile[],
    updated: FilterProfile,
  ): ActionResult<{
    profile: FilterProfile;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    const committed = this.options.commit(
      { profiles: profiles.map((profile) => (profile.id === updated.id ? updated : profile)) },
      PROFILE_SAVE_FAILURE,
    );
    if (!committed.ok) return committed;
    const saved = committed.data.profiles.find((entry) => entry.id === updated.id) ?? updated;
    return ok({
      profile: saved,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  createFilterProfile(profile: unknown): ActionResult<{
    profile: FilterProfile;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    const checked = this.validateProfileInput(profile);
    if (!checked.ok) return { ok: false, error: checked.error };
    const profiles = this.options.getProfiles();
    if (profiles.length >= MAX_FILTER_PROFILES) {
      return fail(
        "profile_limit",
        "Profile limit reached",
        `Cheese supports up to ${MAX_FILTER_PROFILES} filter profiles. Delete one before adding another.`,
      );
    }
    const now = this.options.now();
    const active = this.options.getActiveConfig();
    const created: FilterProfile = {
      id: randomUUID(),
      name: checked.value.name,
      description: checked.value.description,
      filters: structuredClone(active.filters),
      hiddenPacketTypes: structuredClone(active.hiddenPacketTypes),
      detailLevels: structuredClone(active.detailLevels),
      createdAt: now,
      updatedAt: now,
    };
    const committed = this.options.commit(
      { profiles: [...profiles, created], activeProfileId: created.id },
      PROFILE_SAVE_FAILURE,
    );
    if (!committed.ok) return committed;
    const saved = committed.data.profiles.find((entry) => entry.id === created.id) ?? created;
    return ok({
      profile: saved,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  duplicateFilterProfile(id: unknown): ActionResult<{
    profile: FilterProfile;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_profile", "Invalid profile", "The profile identifier is invalid.");
    }
    const profiles = this.options.getProfiles();
    const source = profiles.find((profile) => profile.id === id);
    if (!source) {
      return fail("profile_not_found", "Profile not found", "That profile no longer exists.");
    }
    if (profiles.length >= MAX_FILTER_PROFILES) {
      return fail(
        "profile_limit",
        "Profile limit reached",
        `Cheese supports up to ${MAX_FILTER_PROFILES} filter profiles. Delete one before adding another.`,
      );
    }
    const now = this.options.now();
    const copy: FilterProfile = {
      id: randomUUID(),
      name: uniqueProfileName(source.name, profiles),
      description: source.description,
      filters: structuredClone(source.filters),
      hiddenPacketTypes: structuredClone(source.hiddenPacketTypes),
      detailLevels: structuredClone(source.detailLevels),
      createdAt: now,
      updatedAt: now,
    };
    const committed = this.options.commit({ profiles: [...profiles, copy] }, PROFILE_SAVE_FAILURE);
    if (!committed.ok) return committed;
    const saved = committed.data.profiles.find((entry) => entry.id === copy.id) ?? copy;
    return ok({
      profile: saved,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  updateFilterProfile(
    id: unknown,
    input: unknown,
  ): ActionResult<{
    profile: FilterProfile;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_profile", "Invalid profile", "The profile identifier is invalid.");
    }
    const profiles = this.options.getProfiles();
    const existing = profiles.find((profile) => profile.id === id);
    if (!existing) {
      return fail("profile_not_found", "Profile not found", "That profile no longer exists.");
    }
    const checked = this.validateProfileInput(input, id);
    if (!checked.ok) return { ok: false, error: checked.error };
    const updated: FilterProfile = {
      ...existing,
      name: checked.value.name,
      description: checked.value.description,
      updatedAt: this.options.now(),
    };
    return this.commitProfileUpdate(profiles, updated);
  }

  deleteFilterProfile(id: unknown): ActionResult<{
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_profile", "Invalid profile", "The profile identifier is invalid.");
    }
    const profiles = this.options.getProfiles();
    if (!profiles.some((profile) => profile.id === id)) {
      return fail("profile_not_found", "Profile not found", "That profile no longer exists.");
    }
    const activeProfileId = this.options.getActiveProfileId();
    const committed = this.options.commit(
      {
        profiles: profiles.filter((profile) => profile.id !== id),
        activeProfileId: activeProfileId === id ? null : activeProfileId,
      },
      PROFILE_SAVE_FAILURE,
    );
    if (!committed.ok) return committed;
    return ok({
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  activateFilterProfile(id: unknown): ActionResult<{
    filters: FilterRule[];
    hiddenPacketTypes: HiddenPacketTypes;
    detailLevels: CaptureDetailLevels;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_profile", "Invalid profile", "The profile identifier is invalid.");
    }
    const profile = this.options.getProfiles().find((entry) => entry.id === id);
    if (!profile) {
      return fail("profile_not_found", "Profile not found", "That profile no longer exists.");
    }
    const committed = this.options.commit(
      {
        filters: structuredClone(profile.filters),
        hiddenPacketTypes: structuredClone(profile.hiddenPacketTypes),
        detailLevels: structuredClone(profile.detailLevels),
        activeProfileId: profile.id,
        syncActiveProfile: false,
      },
      PROFILE_SAVE_FAILURE,
    );
    if (!committed.ok) return committed;
    return ok({
      filters: committed.data.filters,
      hiddenPacketTypes: committed.data.hiddenPacketTypes,
      detailLevels: committed.data.detailLevels,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  overwriteFilterProfile(id: unknown): ActionResult<{
    profile: FilterProfile;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof id !== "string" || !id) {
      return fail("invalid_profile", "Invalid profile", "The profile identifier is invalid.");
    }
    const profiles = this.options.getProfiles();
    const existing = profiles.find((profile) => profile.id === id);
    if (!existing) {
      return fail("profile_not_found", "Profile not found", "That profile no longer exists.");
    }
    const active = this.options.getActiveConfig();
    const updated: FilterProfile = {
      ...existing,
      filters: structuredClone(active.filters),
      hiddenPacketTypes: structuredClone(active.hiddenPacketTypes),
      detailLevels: structuredClone(active.detailLevels),
      updatedAt: this.options.now(),
    };
    return this.commitProfileUpdate(profiles, updated);
  }
}
