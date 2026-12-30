import { describe, expect, test } from "bun:test";
import { getPacketSyntax, validatePacketData } from "@/main/protocol/packetSyntax";

describe("packet syntax and validation", () => {
  test("describes packet fields, referenced types, and placeholder examples", () => {
    const result = getPacketSyntax({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.syntax).toMatchObject({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      wireDirection: "toServer",
      name: "use_item",
      sendable: true,
    });
    expect(result.syntax.packetId).toBeGreaterThanOrEqual(0);
    expect(result.syntax.fields.map((field) => field.name)).toEqual([
      "hand",
      "sequence",
      "rotation",
    ]);
    expect(result.syntax.fields[0]?.type).toBe("varint");
    expect(result.syntax.fields[2]).toMatchObject({
      name: "rotation",
      type: "vec2f",
      presence: "required",
    });
    expect(result.syntax.referencedTypes).toHaveProperty("vec2f");
    expect(result.syntax.example).toMatchObject({
      hand: 0,
      sequence: 0,
      rotation: { x: 0, y: 0 },
    });
  });

  test("handles version-specific fields, clientbound direction, and invalid lookups", () => {
    const legacy = getPacketSyntax({
      version: "1.8.8",
      state: "play",
      direction: "outgoing",
      name: "block_place",
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.syntax.fields.map((field) => field.name)).toEqual([
        "location",
        "direction",
        "heldItem",
        "cursorX",
        "cursorY",
        "cursorZ",
      ]);
      expect(legacy.syntax.referencedTypes).toHaveProperty("position");
    }
    const modern = getPacketSyntax({
      version: "26.1",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(modern.ok).toBe(true);
    if (modern.ok) {
      expect(modern.syntax.fields[0]?.type).toContain("main_hand");
    }
    const incoming = getPacketSyntax({
      version: "1.21.4",
      state: "play",
      direction: "incoming",
      name: "system_chat",
    });
    expect(incoming.ok).toBe(true);
    if (incoming.ok) {
      expect(incoming.syntax).toMatchObject({
        direction: "incoming",
        wireDirection: "toClient",
        sendable: false,
      });
      expect(incoming.syntax.fields.map((field) => field.name)).toEqual(["content", "isActionBar"]);
    }
    const typo = getPacketSyntax({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_itm",
    });
    expect(typo.ok).toBe(false);
    if (!typo.ok) {
      expect(typo.error.code).toBe("unknown_packet");
      expect(typo.error.suggestions).toContain("use_item");
    }
    const badVersion = getPacketSyntax({
      version: "9.9.9",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.error.code).toBe("invalid_version");
  });

  test("validates fields, switches, mappers, buffers, and 64-bit normalization", () => {
    const validUse = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_item",
      data: { hand: 0, sequence: 7, rotation: { x: 90, y: 10 }, ignored: true },
    });
    expect(validUse).toMatchObject({
      ok: true,
      name: "use_item",
      errors: [],
    });
    expect(validUse.data).toEqual({ hand: 0, sequence: 7, rotation: { x: 90, y: 10 } });
    expect(validUse.warnings.some((warning) => warning.includes("ignored"))).toBe(true);

    const missing = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_item",
      data: { hand: 0 },
    });
    expect(missing.ok).toBe(false);
    expect(missing.errors.join("\n")).toContain("sequence");
    expect(missing.errors.join("\n")).toContain("rotation");

    const invalidMapper = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "client_command",
      data: { actionId: "not_an_action" },
    });
    expect(invalidMapper.ok).toBe(false);
    expect(invalidMapper.errors.join("\n")).toContain("perform_respawn");

    const numericMapperString = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "client_command",
      data: { actionId: "0" },
    });
    expect(numericMapperString.ok).toBe(true);
    expect(numericMapperString.data).toEqual({ actionId: 0 });
    expect(numericMapperString.warnings.some((warning) => warning.includes("coerced"))).toBe(true);

    const attackOnly = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_entity",
      data: { target: 51, mouse: 1, sneaking: false, hand: 0 },
    });
    expect(attackOnly.ok).toBe(true);
    expect(attackOnly.data).toEqual({ target: 51, mouse: 1, sneaking: false });
    expect(attackOnly.warnings.some((warning) => warning.includes("hand"))).toBe(true);

    const interactMissingHand = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_entity",
      data: { target: 51, mouse: 0, sneaking: false },
    });
    expect(interactMissingHand.ok).toBe(false);
    expect(interactMissingHand.errors.join("\n")).toContain("hand");

    const chat = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "chat_message",
      data: {
        message: "hello",
        timestamp: "123",
        salt: { $cheese: "bigint", v: "456" },
        signature: null,
        offset: 0,
        acknowledged: "0x000000",
      },
    });
    expect(chat.ok).toBe(true);
    expect(chat.errors).toEqual([]);
    expect(chat.data.timestamp).toBe(123n);
    expect(chat.data.salt).toBe(456n);
    expect(Buffer.isBuffer(chat.data.acknowledged)).toBe(true);
    expect((chat.data.acknowledged as Buffer).toString("hex")).toBe("000000");

    const badBuffer = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "chat_message",
      data: {
        message: "hello",
        timestamp: 123,
        salt: 456,
        signature: null,
        offset: 0,
        acknowledged: "0x00",
      },
    });
    expect(badBuffer.ok).toBe(false);
    expect(badBuffer.errors.join("\n")).toContain("3 byte");

    const modernInteract = validatePacketData({
      version: "26.1",
      state: "play",
      direction: "outgoing",
      name: "use_entity",
      data: {
        target: 51,
        hand: "main_hand",
        location: { x: 0, y: 0, z: 0 },
        sneaking: false,
      },
    });
    expect(modernInteract.ok).toBe(true);
    const modernMissingLocation = validatePacketData({
      version: "26.1",
      state: "play",
      direction: "outgoing",
      name: "use_entity",
      data: { target: 51, hand: "main_hand", sneaking: false },
    });
    expect(modernMissingLocation.ok).toBe(false);
  });
});
