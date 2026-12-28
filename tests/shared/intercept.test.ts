import { describe, expect, test } from "bun:test";
import {
  coerceInterceptData,
  createDefaultInterceptConfig,
  formatInterceptJson,
  interceptConfigMatchesPacket,
  packetNameMatchesPattern,
  readInterceptJson,
  readInterceptRuleInput,
  readInterceptRuleRecord,
  ruleMatchesPacket,
  sanitizeInterceptConfig,
} from "@shared/intercept";

describe("intercept rule validation", () => {
  test("normalizes a valid rule and splits/dedupes packet patterns", () => {
    const parsed = readInterceptRuleInput({
      name: "  Chat   rules ",
      description: "  commands and chat ",
      enabled: true,
      direction: "outgoing",
      state: "play",
      patterns: [" *chat*, chat_command ", "CHAT_MESSAGE\n*chat*,", ""],
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        name: "Chat rules",
        description: "commands and chat",
        enabled: true,
        direction: "outgoing",
        state: "play",
        patterns: ["*chat*", "chat_command", "CHAT_MESSAGE"],
      },
    });
  });

  test("rejects malformed rules with readable errors", () => {
    const base = {
      name: "Rule",
      description: "",
      enabled: true,
      direction: "both",
      state: "any",
      patterns: ["*"],
    };
    expect(readInterceptRuleInput(null)).toEqual({ ok: false, error: "Rule must be an object." });
    expect(readInterceptRuleInput({ ...base, name: " " })).toEqual({
      ok: false,
      error: "Rule name is required.",
    });
    expect(readInterceptRuleInput({ ...base, name: "bad\u0007name" })).toEqual({
      ok: false,
      error: "Rule name cannot contain control characters.",
    });
    expect(readInterceptRuleInput({ ...base, enabled: "yes" })).toEqual({
      ok: false,
      error: "Rule enabled state must be true or false.",
    });
    expect(readInterceptRuleInput({ ...base, direction: "sideways" })).toEqual({
      ok: false,
      error: "Direction must be both, incoming, or outgoing.",
    });
    expect(readInterceptRuleInput({ ...base, state: "lobby" })).toEqual({
      ok: false,
      error: "State must be any or a valid protocol state.",
    });
    expect(readInterceptRuleInput({ ...base, patterns: [] })).toEqual({
      ok: false,
      error: "Add at least one packet pattern, or use * to match every packet.",
    });
    expect(readInterceptRuleInput({ ...base, patterns: [42] })).toEqual({
      ok: false,
      error: "Packet patterns must be a list of globs.",
    });
    expect(readInterceptRuleInput({ ...base, patterns: ["a", "b", "c", "d"] }).ok).toBe(true);
    expect(readInterceptRuleInput({ ...base, patterns: ["x".repeat(129)] }).ok).toBe(false);
    expect(
      readInterceptRuleInput({ ...base, patterns: Array.from({ length: 33 }, (_, i) => `p${i}`) })
        .ok,
    ).toBe(false);
  });

  test("reads persisted records only when the id and fields are valid", () => {
    expect(
      readInterceptRuleRecord({
        id: "rule-abc_1",
        name: "Chat",
        description: "",
        enabled: false,
        direction: "incoming",
        state: "configuration",
        patterns: ["*"],
        createdAt: 4,
        updatedAt: 9,
      }),
    ).toMatchObject({ id: "rule-abc_1", name: "Chat", enabled: false, createdAt: 4 });
    expect(readInterceptRuleRecord({ id: "bad id", name: "Chat" })).toBeNull();
    expect(readInterceptRuleRecord({ id: "rule-1", name: "" })).toBeNull();
  });

  test("sanitizes persisted config defensively", () => {
    expect(sanitizeInterceptConfig(null)).toEqual(createDefaultInterceptConfig());
    const sanitized = sanitizeInterceptConfig({
      enabled: "yes",
      rules: [
        {
          id: "rule-1",
          name: "Chat",
          description: "",
          enabled: true,
          direction: "both",
          state: "play",
          patterns: ["*chat*"],
          createdAt: 1,
          updatedAt: 2,
        },
        { id: "bad id", name: "Ignored" },
      ],
      script: "return packet.data;",
    });
    expect(sanitized.enabled).toBe(false);
    expect(sanitized.rules).toHaveLength(1);
    expect(sanitized).not.toHaveProperty("script");

    const emptyRules = sanitizeInterceptConfig({ rules: [] });
    expect(emptyRules.rules).toEqual([]);
  });
});

describe("intercept packet matching", () => {
  const config = {
    ...createDefaultInterceptConfig(),
    enabled: true,
    rules: [
      {
        id: "rule-chat",
        name: "Chat",
        description: "",
        enabled: true,
        direction: "outgoing" as const,
        state: "play" as const,
        patterns: ["*chat*", "chat_command"],
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: "rule-off",
        name: "Disabled",
        description: "",
        enabled: false,
        direction: "both" as const,
        state: "any" as const,
        patterns: ["*"],
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  };

  test("matches globs case-insensitively including custom payload channel suffixes", () => {
    expect(packetNameMatchesPattern("player_chat", "*chat*")).toBe(true);
    expect(packetNameMatchesPattern("custom_payload|mymod:status", "*mymod:stat?s")).toBe(true);
    expect(packetNameMatchesPattern("chat_command", "chat")).toBe(false);
    expect(packetNameMatchesPattern("keep_alive", "")).toBe(false);
  });

  test("requires enabled config, enabled rule, direction, and state", () => {
    const packet = {
      direction: "outgoing" as const,
      state: "play" as const,
      name: "player_chat",
    };
    expect(interceptConfigMatchesPacket(config, packet)).toBe(true);
    expect(interceptConfigMatchesPacket({ ...config, enabled: false }, packet)).toBe(false);
    expect(interceptConfigMatchesPacket(config, { ...packet, direction: "incoming" })).toBe(false);
    expect(interceptConfigMatchesPacket(config, { ...packet, state: "configuration" })).toBe(false);
    expect(interceptConfigMatchesPacket(config, { ...packet, name: "keep_alive" })).toBe(false);
    expect(ruleMatchesPacket(config.rules[1]!, packet)).toBe(false);
    expect(
      ruleMatchesPacket({ ...config.rules[0]!, state: "any", direction: "both" }, packet),
    ).toBe(true);
  });
});

describe("intercept JSON editing codec", () => {
  test("round-trips BigInt, protodef-style Long arrays, and bytes losslessly", () => {
    const longLike = [0, 7] as unknown as number[];
    Object.defineProperty(longLike, "valueOf", { value: () => 99n });
    const data = {
      id: 12345678901234567890n,
      longLike,
      bytes: Buffer.from([0x00, 0xab, 0xff]),
      nested: { signed: -5n, flag: true, list: [1, "two", null] },
    };
    const json = formatInterceptJson(data);
    expect(json).toContain('"$cheese": "bigint"');
    expect(json).toContain('"$cheese": "bytes"');
    expect(json).toContain('"v": "00abff"');
    const parsed = readInterceptJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toEqual({
      id: 12345678901234567890n,
      longLike: 99n,
      bytes: Buffer.from([0x00, 0xab, 0xff]),
      nested: { signed: -5n, flag: true, list: [1, "two", null] },
    });
  });

  test("reports JSON and tag errors without throwing", () => {
    expect(readInterceptJson("{")).toMatchObject({ ok: false });
    expect(readInterceptJson("   ")).toMatchObject({ ok: false });
    expect(readInterceptJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(readInterceptJson('{"$cheese":"bigint","v":"nope"}')).toMatchObject({ ok: false });
    expect(readInterceptJson('{"$cheese":"bytes","v":"abc"}')).toMatchObject({ ok: false });
  });

  test("coerces plain numeric and hex edits in formerly BigInt/byte fields", () => {
    const original = {
      id: 123n,
      bytes: Buffer.from([1]),
      nested: { list: [5n, { flag: 2n }] },
    };
    const edited = {
      id: "456",
      bytes: "0x0a 0b",
      nested: { list: [7, { flag: 8 }] },
      added: "kept",
    };
    expect(coerceInterceptData(edited, original)).toEqual({
      id: 456n,
      bytes: Buffer.from([0x0a, 0x0b]),
      nested: { list: [7n, { flag: 8n }] },
      added: "kept",
    });
    expect(coerceInterceptData({ id: 1.5, bytes: "not-hex" }, original)).toEqual({
      id: 1.5,
      bytes: "not-hex",
    });
  });
});
