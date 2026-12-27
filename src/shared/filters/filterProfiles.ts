import type { FilterProfile, FilterProfileInput } from "@shared/contracts/models";
import { isRecord } from "@shared/validation/guards";
import { sanitizeCaptureDetailLevels } from "./captureDetail";
import {
  MAX_FILTER_DESCRIPTION,
  MAX_FILTER_ID_LENGTH,
  MAX_FILTER_NAME,
  normalizeFilterName,
  sanitizeFilterRules,
  uniqueNameWithCopySuffix,
} from "./filters";
import { sanitizeHiddenPacketTypesState } from "./hiddenPackets";

export const MAX_FILTER_PROFILES = 20;
export const MAX_PROFILE_NAME = MAX_FILTER_NAME;
export const MAX_PROFILE_DESCRIPTION = MAX_FILTER_DESCRIPTION;

export interface FilterProfileFieldErrors {
  name?: string;
  description?: string;
}

export function normalizeProfileName(name: string): string {
  return normalizeFilterName(name);
}

/** Validate and normalize an untrusted profile name/description payload. */
export function readFilterProfileInput(value: unknown): FilterProfileInput | null {
  if (!isRecord(value)) return null;
  const { name, description } = value;
  if (typeof name !== "string") return null;
  if (description !== undefined && typeof description !== "string") return null;
  return {
    name: normalizeProfileName(name),
    description: (description ?? "").trim(),
  };
}

export function validateFilterProfileInput(
  input: FilterProfileInput,
  existing: readonly FilterProfile[],
  currentId?: string,
): FilterProfileFieldErrors {
  const errors: FilterProfileFieldErrors = {};
  const name = normalizeProfileName(input.name);
  if (!name) {
    errors.name = "Give this profile a name.";
  } else if (name.length > MAX_PROFILE_NAME) {
    errors.name = `Keep the profile name under ${MAX_PROFILE_NAME} characters.`;
  } else if (
    existing.some(
      (profile) => profile.id !== currentId && profile.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    errors.name = "A profile with this name already exists.";
  }
  if (input.description.trim().length > MAX_PROFILE_DESCRIPTION) {
    errors.description = `Keep the description under ${MAX_PROFILE_DESCRIPTION} characters.`;
  }
  return errors;
}

/** `PvP` → `PvP copy`, `PvP copy 2`, … within the profile name limit. */
export function uniqueProfileName(base: string, existing: readonly FilterProfile[]): string {
  return uniqueNameWithCopySuffix(
    base,
    existing.map((profile) => profile.name),
    "Profile",
    MAX_PROFILE_NAME,
  );
}

function readTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Sanitize persisted or externally edited named profiles. Each profile holds
 * its own rules, hidden packet type map, and detail level table; invalid
 * entries are dropped rather than failing bootstrap or hot reload.
 */
export function sanitizeFilterProfilesState(
  value: unknown,
  allowedVersions?: readonly string[],
): FilterProfile[] {
  if (!Array.isArray(value)) return [];
  const profiles: FilterProfile[] = [];
  const seenIds = new Set<string>();
  for (const raw of value) {
    if (profiles.length >= MAX_FILTER_PROFILES) break;
    if (!isRecord(raw)) continue;
    const input = readFilterProfileInput({
      name: raw.name,
      description: raw.description ?? "",
    });
    if (!input) continue;
    if (!input.name || input.name.length > MAX_PROFILE_NAME) continue;
    if (input.description.length > MAX_PROFILE_DESCRIPTION) continue;
    const { id, createdAt, updatedAt } = raw;
    if (typeof id !== "string" || !id || id.length > MAX_FILTER_ID_LENGTH) continue;
    if (seenIds.has(id)) continue;
    if (profiles.some((profile) => profile.name.toLowerCase() === input.name.toLowerCase())) {
      continue;
    }
    const created = readTimestamp(createdAt);
    const updated = readTimestamp(updatedAt);
    if (created === null || updated === null) continue;
    profiles.push({
      id,
      name: input.name,
      description: input.description,
      filters: sanitizeFilterRules(raw.filters),
      hiddenPacketTypes: sanitizeHiddenPacketTypesState(raw.hiddenPacketTypes, allowedVersions),
      detailLevels: sanitizeCaptureDetailLevels(raw.detailLevels),
      createdAt: created,
      updatedAt: updated,
    });
    seenIds.add(id);
  }
  return profiles;
}
