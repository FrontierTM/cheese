import { describe, expect, test } from "bun:test";
import {
  createDefaultInterceptConfig,
  createEmptyInterceptSnapshot,
  type InterceptRule,
  type InterceptSnapshot,
  sanitizeInterceptSnapshot,
} from "@shared/intercept";
import {
  formatRuleScope,
  interceptJsonError,
  interceptSummaryLine,
  isRuleDraftDirty,
  newInterceptRuleDraft,
  patternsToText,
  ruleDraftFromRecord,
  ruleDraftToInput,
  suggestInterceptRuleName,
  textToPatterns,
} from "@/renderer/lib/intercept/interceptUi";

const RULE: InterceptRule = {
  id: "rule-chat",
  name: "Chat",
  description: "Chat packets",
  enabled: true,
  direction: "outgoing",
  state: "play",
  patterns: ["*chat*", "chat_command"],
  createdAt: 1,
  updatedAt: 2,
};

function snapshot(overrides: Partial<InterceptSnapshot> = {}): InterceptSnapshot {
  return {
    config: { ...createDefaultInterceptConfig(), enabled: true, rules: [RULE] },
    queue: [],
    pausedId: null,
    ...overrides,
  };
}

describe("intercept UI helpers", () => {
  test("parses, dedupes, and formats packet pattern lists", () => {
    expect(textToPatterns(" *chat*, chat_command\n*CHAT* , ")).toEqual(["*chat*", "chat_command"]);
    expect(patternsToText(["a", "b"])).toBe("a, b");
    expect(textToPatterns(" \n, ")).toEqual([]);
  });

  test("builds, names, converts, and dirties rule drafts", () => {
    expect(suggestInterceptRuleName([])).toBe("Untitled rule");
    expect(suggestInterceptRuleName([{ name: "untitled rule" }])).toBe("Untitled rule 2");
    const draft = newInterceptRuleDraft([{ name: "Untitled rule" }]);
    expect(draft).toMatchObject({
      id: null,
      name: "Untitled rule 2",
      direction: "both",
      state: "any",
      patternsText: "*",
      enabled: true,
    });
    expect(ruleDraftToInput(draft)).toMatchObject({ patterns: ["*"], enabled: true });

    const existing = ruleDraftFromRecord(RULE);
    expect(existing.patternsText).toBe("*chat*, chat_command");
    expect(isRuleDraftDirty(existing, RULE)).toBe(false);
    expect(isRuleDraftDirty(existing, null)).toBe(true);
    expect(isRuleDraftDirty({ ...existing, patternsText: "*" }, RULE)).toBe(true);
    expect(isRuleDraftDirty({ ...existing, direction: "both" }, RULE)).toBe(true);
  });

  test("formats rule scopes and summary lines", () => {
    expect(formatRuleScope(RULE)).toBe("Outgoing · Play");
    expect(formatRuleScope({ direction: "both", state: "any" })).toBe(
      "Both directions · Any state",
    );

    expect(
      interceptSummaryLine({ ...snapshot(), config: { ...snapshot().config, enabled: false } }),
    ).toBe("Intercept off · 1 rule (1 enabled)");
    const held = snapshot({
      queue: [
        {
          id: "held-1",
          status: "paused",
          version: "1.20.4",
          state: "play",
          direction: "outgoing",
          packetId: 1,
          name: "chat_command",
          length: 10,
          timestamp: 1,
        },
        {
          id: "held-2",
          status: "queued",
          version: "1.20.4",
          state: "play",
          direction: "incoming",
          packetId: 2,
          name: "keep_alive",
          length: 9,
          timestamp: 2,
        },
      ],
      pausedId: "held-1",
    });
    expect(interceptSummaryLine(held)).toBe(
      "Intercept on · 1 rule (1 enabled) · 1 paused · 1 queued",
    );
  });

  test("flags invalid or non-object JSON drafts", () => {
    expect(interceptJsonError("{")).not.toBeNull();
    expect(interceptJsonError("[]")).toBe("Packet data must be a JSON object.");
    expect(interceptJsonError('{"a":1}')).toBeNull();
    expect(interceptJsonError('{"keepAliveId":{"$cheese":"bigint","v":"9"}}')).toBeNull();
  });

  test("sanitizes snapshots defensively for bootstrap and pushed events", () => {
    expect(sanitizeInterceptSnapshot(null)).toEqual(createEmptyInterceptSnapshot());
    const sanitized = sanitizeInterceptSnapshot({
      config: snapshot().config,
      queue: [{ ...heldItem("held-1", "paused") }, heldItem("held-2", "queued"), { id: "bad" }],
      pausedId: "held-1",
    });
    expect(sanitized.queue.map((item) => item.id)).toEqual(["held-1", "held-2"]);
    expect(sanitized.pausedId).toBe("held-1");

    const noPaused = sanitizeInterceptSnapshot({
      config: snapshot().config,
      queue: [heldItem("held-1", "queued")],
      pausedId: "held-1",
    });
    expect(noPaused.pausedId).toBeNull();
    expect(sanitizeInterceptSnapshot({ queue: "nope" }).queue).toEqual([]);
  });

  test("empty snapshot defaults are independent copies", () => {
    const first = createEmptyInterceptSnapshot();
    first.config.rules[0]!.patterns.push("changed");
    expect(createEmptyInterceptSnapshot().config.rules[0]!.patterns).toEqual(["*"]);
  });
});

function heldItem(id: string, status: "paused" | "queued") {
  return {
    id,
    status,
    version: "1.20.4",
    state: "play",
    direction: "outgoing",
    packetId: 4,
    name: "chat_command",
    length: 10,
    timestamp: 100,
  };
}
