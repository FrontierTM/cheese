import type { FilterProfile, FilterProfileInput } from "@shared/contracts/models";
import { countNonDefaultCaptureDetailLevels } from "@shared/filters/captureDetail";
import {
  type FilterProfileFieldErrors,
  normalizeProfileName,
  validateFilterProfileInput,
} from "@shared/filters/filterProfiles";
import { hiddenPacketTypeCount } from "@shared/filters/hiddenPackets";
import { formatCount } from "@/renderer/lib/text/format";

/** Summary line shown under each saved profile: rules, hidden types, detail overrides. */
export function formatProfileCounts(profile: FilterProfile): string {
  const hidden = hiddenPacketTypeCount(profile.hiddenPacketTypes);
  const overrides = countNonDefaultCaptureDetailLevels(profile.detailLevels);
  const rules = formatCount(profile.filters.length);
  const parts = [`${rules} ${profile.filters.length === 1 ? "rule" : "rules"}`];
  parts.push(`${formatCount(hidden)} hidden`);
  if (overrides > 0) {
    parts.push(`${formatCount(overrides)} detail ${overrides === 1 ? "override" : "overrides"}`);
  }
  return parts.join(" · ");
}

export interface ProfileDraft {
  input: FilterProfileInput;
  errors: FilterProfileFieldErrors;
}

/** Normalize a name/description draft and validate it against the current profiles. */
export function validateProfileDraft(
  name: string,
  description: string,
  profiles: readonly FilterProfile[],
  currentId?: string,
): ProfileDraft {
  const input: FilterProfileInput = {
    name: normalizeProfileName(name),
    description: description.trim(),
  };
  return {
    input,
    errors: validateFilterProfileInput(input, profiles, currentId),
  };
}

/** First non-empty field error for a draft, in field order. */
export function firstProfileError(errors: FilterProfileFieldErrors): string | undefined {
  return Object.values(errors).find(Boolean);
}
