import { describe, expect, test } from "bun:test";
import { searchPacketSyntax } from "@/main/protocol/packetSearch";

describe("packet syntax search", () => {
  test("searches by field, type, enum value, packet name, state, and direction", () => {
    const byField = searchPacketSyntax({
      version: "1.21.4",
      field: "hand",
      state: "play",
      direction: "outgoing",
      limit: 20,
    });
    expect(byField.ok).toBe(true);
    if (!byField.ok) throw new Error(byField.error.message);
    expect(byField.result.total).toBeGreaterThanOrEqual(3);
    const useItemField = byField.result.packets.find((packet) => packet.name === "use_item");
    expect(useItemField?.matches.fields).toEqual([
      { path: "hand", type: "varint", presence: "required" },
    ]);

    const byType = searchPacketSyntax({
      version: "1.21.4",
      type: "vec2f",
      state: "play",
      direction: "outgoing",
    });
    expect(byType.ok).toBe(true);
    if (byType.ok) {
      expect(byType.result.packets.map((packet) => packet.name)).toEqual(["use_item"]);
      expect(byType.result.packets[0]?.matches.types).toEqual([
        { path: "rotation", type: "vec2f" },
      ]);
    }

    const byEnum = searchPacketSyntax({
      version: "1.21.4",
      enumValue: "perform_respawn",
      state: "play",
      direction: "outgoing",
    });
    expect(byEnum.ok).toBe(true);
    if (byEnum.ok) {
      expect(byEnum.result.packets.map((packet) => packet.name)).toEqual(["client_command"]);
      expect(byEnum.result.packets[0]?.matches.enumValues).toEqual([
        { path: "actionId", key: "0", value: "perform_respawn" },
      ]);
    }

    const modernEnum = searchPacketSyntax({
      version: "26.1",
      enumValue: "off_hand",
      state: "play",
      direction: "outgoing",
      limit: 20,
    });
    expect(modernEnum.ok).toBe(true);
    if (modernEnum.ok) {
      const names = modernEnum.result.packets.map((packet) => packet.name);
      expect(names).toContain("use_item");
      expect(names).toContain("use_entity");
      const useItem = modernEnum.result.packets.find((packet) => packet.name === "use_item");
      expect(useItem?.matches.enumValues).toContainEqual({
        path: "hand",
        key: "1",
        value: "off_hand",
      });
    }

    const byQuery = searchPacketSyntax({
      version: "1.21.4",
      query: "respawn",
      state: "play",
      direction: "outgoing",
    });
    expect(byQuery.ok).toBe(true);
    if (byQuery.ok) {
      expect(byQuery.result.packets[0]?.name).toBe("client_command");
      expect(byQuery.result.packets[0]?.matches.enumValues).toContainEqual({
        path: "actionId",
        key: "0",
        value: "perform_respawn",
      });
    }

    const globQuery = searchPacketSyntax({
      version: "1.21.4",
      query: "*chat*",
      state: "play",
      limit: 20,
    });
    expect(globQuery.ok).toBe(true);
    if (globQuery.ok) {
      const names = globQuery.result.packets.map((packet) => packet.name);
      expect(names).toContain("chat_message");
      expect(names).toContain("player_chat");
    }
  });

  test("filters by state and direction and supports combined filters, paging, and errors", () => {
    const login = searchPacketSyntax({
      version: "1.21.4",
      state: "login",
      direction: "outgoing",
      limit: 50,
    });
    expect(login.ok).toBe(true);
    if (login.ok) {
      expect(login.result.total).toBe(5);
      expect(login.result.packets.map((packet) => packet.name)).toContain("login_start");
      expect(login.result.packets.map((packet) => packet.name)).toContain("cookie_response");
      expect(
        login.result.packets.every(
          (packet) => packet.state === "login" && packet.direction === "outgoing",
        ),
      ).toBe(true);
      expect(login.result.packets[0]?.matches).toEqual({
        packetName: false,
        fields: [],
        types: [],
        enumValues: [],
      });
    }

    const incomingChat = searchPacketSyntax({
      version: "1.21.4",
      state: "play",
      direction: "incoming",
      query: "system_chat",
    });
    expect(incomingChat.ok).toBe(true);
    if (incomingChat.ok) {
      const hit = incomingChat.result.packets.find((packet) => packet.name === "system_chat");
      expect(hit?.matches.packetName).toBe(true);
      expect(hit?.direction).toBe("incoming");
    }

    const combined = searchPacketSyntax({
      version: "26.1",
      field: "hand",
      type: "mapper",
      state: "play",
      direction: "outgoing",
    });
    expect(combined.ok).toBe(true);
    if (combined.ok) {
      const hit = combined.result.packets.find((packet) => packet.name === "use_item");
      expect(hit?.matches.fields.map((field) => field.path)).toContain("hand");
      expect(hit?.matches.types.map((field) => field.path)).toContain("hand");
    }

    const paged = searchPacketSyntax({
      version: "1.21.4",
      query: "use",
      state: "play",
      direction: "outgoing",
      limit: 1,
      offset: 1,
    });
    expect(paged.ok).toBe(true);
    if (paged.ok) {
      expect(paged.result.total).toBeGreaterThan(1);
      expect(paged.result.count).toBe(1);
      expect(paged.result.limit).toBe(1);
      expect(paged.result.offset).toBe(1);
    }

    const empty = searchPacketSyntax({
      version: "1.21.4",
      field: "definitely_not_a_field",
    });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.result).toMatchObject({ total: 0, count: 0, packets: [] });

    const badVersion = searchPacketSyntax({ version: "9.9.9", query: "chat" });
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.error.code).toBe("invalid_version");
  });
});
