import { describe, expect, test } from "bun:test";
import { comparePacketSyntax } from "@/main/protocol/packetCompare";
import {
  getPacketSyntax,
  validateAndEncodePacket,
  validatePacketData,
} from "@/main/protocol/packetSyntax";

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

    const encoded = validateAndEncodePacket({
      version: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "client_command",
      data: { actionId: "request_stats" },
    });
    expect(encoded.ok).toBe(true);
    if (encoded.ok) {
      expect(encoded.raw.toString("hex")).toBe("0a01");
      expect(encoded.sendable).toBe(true);
    }
    const incomingValidation = validatePacketData({
      version: "1.21.4",
      state: "play",
      direction: "incoming",
      name: "close_window",
      data: { windowId: 0 },
    });
    expect(incomingValidation.ok).toBe(true);
    expect(incomingValidation.sendable).toBe(false);
    const nonPlayValidation = validatePacketData({
      version: "1.21.4",
      state: "handshaking",
      direction: "outgoing",
      name: "set_protocol",
      data: { protocolVersion: 769, serverHost: "localhost", serverPort: 25565, nextState: 2 },
    });
    expect(nonPlayValidation.ok).toBe(true);
    expect(nonPlayValidation.sendable).toBe(false);
  });

  test("compares packet syntax across versions, renames, fields, mappings, and referenced types", () => {
    const renamed = comparePacketSyntax({
      fromVersion: "1.8.8",
      toVersion: "1.9.4",
      state: "play",
      direction: "outgoing",
      name: "client_command",
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) throw new Error(renamed.error.message);
    expect(renamed.comparison).toMatchObject({
      name: "client_command",
      status: "changed",
      same: false,
      packetId: { from: 22, to: 3, changed: true },
      fields: { added: [], removed: [], changed: [] },
      mappingChanges: [],
    });
    expect(renamed.comparison.fields.renamed).toEqual([
      expect.objectContaining({
        from: "payload",
        to: "actionId",
        type: expect.stringContaining("varint mapper"),
      }),
    ]);
    expect(renamed.comparison.summary.join(" ")).toContain("payload -> actionId");

    const added = comparePacketSyntax({
      fromVersion: "1.8.8",
      toVersion: "1.9.4",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error(added.error.message);
    expect(added.comparison).toMatchObject({
      status: "added",
      same: false,
      from: { version: "1.8.8", found: false, packetId: null },
      to: { version: "1.9.4", found: true, packetId: expect.any(Number) },
      example: { from: null },
    });
    expect(added.comparison.from.error?.code).toBe("unknown_packet");
    expect(added.comparison.fields.added.map((field) => field.name)).toEqual(["hand"]);

    const removed = comparePacketSyntax({
      fromVersion: "1.21.4",
      toVersion: "1.8.8",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.comparison.status).toBe("removed");
      expect(removed.comparison.to.found).toBe(false);
      expect(removed.comparison.fields.removed.map((field) => field.name)).toEqual([
        "hand",
        "sequence",
        "rotation",
      ]);
      expect(removed.comparison.referencedTypes.removed.map((entry) => entry.name)).toContain(
        "vec2f",
      );
      expect(removed.comparison.example.to).toBeNull();
    }

    const addedField = comparePacketSyntax({
      fromVersion: "1.21.4",
      toVersion: "26.1",
      state: "play",
      direction: "outgoing",
      name: "chat_message",
    });
    expect(addedField.ok).toBe(true);
    if (addedField.ok) {
      expect(addedField.comparison.status).toBe("changed");
      expect(addedField.comparison.fields.added).toEqual([
        expect.objectContaining({ name: "checksum", type: "u8", index: 6 }),
      ]);
      expect(addedField.comparison.fields.removed).toEqual([]);
      expect(addedField.comparison.fields.changed).toEqual([]);
    }

    const mapped = comparePacketSyntax({
      fromVersion: "1.21.4",
      toVersion: "26.1",
      state: "play",
      direction: "outgoing",
      name: "client_command",
    });
    expect(mapped.ok).toBe(true);
    if (mapped.ok) {
      expect(mapped.comparison.fields.changed).toEqual([
        expect.objectContaining({ name: "actionId", changes: ["type", "schema"] }),
      ]);
      expect(mapped.comparison.mappingChanges).toEqual([
        {
          path: "actionId",
          added: [{ key: "2", value: "request_gamerule_values" }],
          removed: [],
          changed: [],
        },
      ]);
    }

    const referenced = comparePacketSyntax({
      fromVersion: "1.20.4",
      toVersion: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "close_window",
    });
    expect(referenced.ok).toBe(true);
    if (referenced.ok) {
      expect(referenced.comparison.fields.changed).toEqual([
        expect.objectContaining({ name: "windowId", changes: ["type", "schema"] }),
      ]);
      expect(referenced.comparison.referencedTypes.added).toEqual([
        expect.objectContaining({ name: "ContainerID", type: "varint" }),
      ]);
    }

    const unchanged = comparePacketSyntax({
      fromVersion: "1.21.4",
      toVersion: "1.21.5",
      state: "play",
      direction: "outgoing",
      name: "held_item_slot",
    });
    expect(unchanged.ok).toBe(true);
    if (unchanged.ok) {
      expect(unchanged.comparison).toMatchObject({ status: "unchanged", same: true });
      expect(unchanged.comparison.summary[0]).toContain("No packet-id or schema differences");
    }

    const missing = comparePacketSyntax({
      fromVersion: "1.8.8",
      toVersion: "1.9.4",
      state: "play",
      direction: "outgoing",
      name: "use_itm",
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe("unknown_packet");
      expect(missing.error.suggestions).toContain("use_item");
    }
    const invalid = comparePacketSyntax({
      fromVersion: "9.9.9",
      toVersion: "1.21.4",
      state: "play",
      direction: "outgoing",
      name: "use_item",
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_version");
  });
});
