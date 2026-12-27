import type { FilterFileSnapshot, FilterProfile } from "@shared/contracts/models";
import { isRecord } from "@shared/validation/guards";
import { sanitizeCaptureDetailLevels } from "./captureDetail";
import { sanitizeFilterProfilesState } from "./filterProfiles";
import { normalizeRecentSearches, sanitizeFilterRules } from "./filters";
import { sanitizeHiddenPacketTypesState } from "./hiddenPackets";

function syncActiveProfile(
  profiles: FilterProfile[],
  activeProfileId: string | null,
  snapshot: Pick<FilterFileSnapshot, "filters" | "hiddenPacketTypes" | "detailLevels">,
): FilterProfile[] {
  if (!activeProfileId) return profiles;
  let changed = false;
  const next = profiles.map((profile) => {
    if (profile.id !== activeProfileId) return profile;
    changed = true;
    return {
      ...profile,
      filters: structuredClone(snapshot.filters),
      hiddenPacketTypes: structuredClone(snapshot.hiddenPacketTypes),
      detailLevels: structuredClone(snapshot.detailLevels),
    };
  });
  return changed ? next : profiles;
}

/**
 * Sanitize a parsed `filters.json` object (or a partial object from tests).
 * Top-level live fields win over an active profile snapshot; the active profile
 * is then re-synced so the persisted mirror stays consistent.
 */
export function sanitizeFilterFileState(
  value: unknown,
  allowedVersions?: readonly string[],
): FilterFileSnapshot {
  const record = isRecord(value) ? value : {};
  const filters = sanitizeFilterRules(record.filters);
  const recentSearches = normalizeRecentSearches(record.recentSearches) ?? [];
  const hiddenPacketTypes = sanitizeHiddenPacketTypesState(
    record.hiddenPacketTypes,
    allowedVersions,
  );
  const detailLevels = sanitizeCaptureDetailLevels(record.detailLevels);
  const rawProfiles = sanitizeFilterProfilesState(record.profiles, allowedVersions);
  const rawActiveId = record.activeProfileId;
  const activeProfileId =
    typeof rawActiveId === "string" && rawProfiles.some((profile) => profile.id === rawActiveId)
      ? rawActiveId
      : null;
  const profiles = syncActiveProfile(rawProfiles, activeProfileId, {
    filters,
    hiddenPacketTypes,
    detailLevels,
  });
  return {
    filters,
    recentSearches,
    hiddenPacketTypes,
    detailLevels,
    profiles,
    activeProfileId,
  };
}

/**
 * Validate the top-level JSON shape of a hand-edited `filters.json` before
 * applying it on hot reload. Entry-level errors are handled by the sanitizers;
 * this catches wrong field kinds and non-object documents with a readable error.
 */
export function validateFilterFileShape(value: unknown): string | null {
  if (!isRecord(value)) return "filters.json must contain a JSON object.";
  for (const key of ["filters", "recentSearches", "profiles"] as const) {
    if (key in value && !Array.isArray(value[key])) return `"${key}" must be an array.`;
  }
  for (const key of ["hiddenPacketTypes", "detailLevels"] as const) {
    if (key in value && !isRecord(value[key])) return `"${key}" must be an object.`;
  }
  if (
    "activeProfileId" in value &&
    value.activeProfileId !== null &&
    typeof value.activeProfileId !== "string"
  ) {
    return '"activeProfileId" must be a profile id or null.';
  }
  return null;
}
