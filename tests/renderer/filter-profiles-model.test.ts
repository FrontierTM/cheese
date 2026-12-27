import { describe, expect, test } from "bun:test";
import type { FilterProfile } from "@shared/contracts/models";
import { createDefaultCaptureDetailLevels } from "@shared/filters/captureDetail";
import { MAX_PROFILE_DESCRIPTION } from "@shared/filters/filterProfiles";
import {
  firstProfileError,
  formatProfileCounts,
  validateProfileDraft,
} from "@/renderer/features/filters/profiles/filterProfilesModel";

function profile(overrides: Partial<FilterProfile> = {}): FilterProfile {
  return {
    id: "p1",
    name: "PvP triage",
    description: "",
    filters: [
      {
        id: "f1",
        name: "Keep alives",
        description: "",
        query: "packet:keep_alive",
        color: "cheese",
        enabled: true,
        actions: { highlight: true, alert: "off", capture: "keep" },
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    hiddenPacketTypes: {
      "1.20.4": [{ name: "keep_alive", state: "play", direction: "incoming" }],
    },
    detailLevels: {
      ...createDefaultCaptureDetailLevels(),
      play: { incoming: "off", outgoing: "full" },
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("filter profiles model", () => {
  test("summarizes rules, hidden types, and detail overrides", () => {
    expect(formatProfileCounts(profile())).toBe("1 rule · 1 hidden · 1 detail override");
    expect(
      formatProfileCounts(
        profile({
          filters: [],
          hiddenPacketTypes: {},
          detailLevels: createDefaultCaptureDetailLevels(),
        }),
      ),
    ).toBe("0 rules · 0 hidden");
    const twoOverrides = profile({
      detailLevels: {
        ...createDefaultCaptureDetailLevels(),
        play: { incoming: "off", outgoing: "metadata" },
      },
    });
    expect(formatProfileCounts(twoOverrides)).toContain("2 detail overrides");
  });

  test("normalizes drafts and reports validation errors", () => {
    const draft = validateProfileDraft("  PvP triage  ", "  desc  ", [profile()]);
    expect(draft.input).toEqual({ name: "PvP triage", description: "desc" });
    expect(draft.errors).toEqual({ name: "A profile with this name already exists." });

    const empty = validateProfileDraft("   ", "", []);
    expect(empty.errors.name).toBe("Give this profile a name.");
    expect(firstProfileError(empty.errors)).toBe("Give this profile a name.");

    const tooLong = validateProfileDraft("New", "x".repeat(MAX_PROFILE_DESCRIPTION + 1), [
      profile(),
    ]);
    expect(firstProfileError(tooLong.errors)).toContain("description");

    const renameSelf = validateProfileDraft("PvP triage", "", [profile()], "p1");
    expect(renameSelf.errors).toEqual({});
    expect(firstProfileError(renameSelf.errors)).toBeUndefined();
  });
});
