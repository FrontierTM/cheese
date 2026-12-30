import { describe, expect, test } from "bun:test";
import { loadVersionData, SUPPORTED_VERSIONS } from "@/main/protocol/catalog";
import { deserializePacket, serializePacket } from "@/main/protocol/packetSerialize";
import { getPacketSyntax, validateAndEncodePacket } from "@/main/protocol/packetSyntax";

const VERSION = "1.21.11";

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining !== 0);
  return Buffer.from(bytes);
}

function customClickActionPayload(id: string, nbtHex: string): Buffer {
  const idBytes = Buffer.from(id, "utf8");
  const nbtBytes = Buffer.from(nbtHex, "hex");
  return Buffer.concat([
    Buffer.from([0x41]),
    encodeVarInt(idBytes.length),
    idBytes,
    encodeVarInt(nbtBytes.length),
    nbtBytes,
  ]);
}

describe("custom_click_action protocol fix", () => {
  test("uses length-prefixed optional NBT for every packaged version that defines the packet", () => {
    let checked = 0;
    for (const version of SUPPORTED_VERSIONS) {
      const protocol = loadVersionData(version).protocol as {
        types?: Record<string, unknown>;
      };
      const definition = protocol.types?.packet_common_custom_click_action;
      if (!Array.isArray(definition) || !Array.isArray(definition[1])) continue;
      const field = (definition[1] as Array<{ name?: unknown; type?: unknown }>).find(
        (entry) => entry.name === "nbt",
      );
      expect(field?.type).toBe("anonLengthPrefixedNbt");
      expect(protocol.types?.anonLengthPrefixedNbt).toBe("native");
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  test("encodes NBT after a VarInt byte-length prefix", () => {
    const raw = serializePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      name: "custom_click_action",
      data: {
        id: "donutorders:input_submit",
        nbt: {
          type: "compound",
          value: { input: { type: "string", value: "diamond" } },
        },
      },
    });

    expect(raw.toString("hex")).toBe(
      customClickActionPayload(
        "donutorders:input_submit",
        "0a080005696e70757400076469616d6f6e6400",
      ).toString("hex"),
    );
  });

  test("encodes an absent payload as a length-1 TAG_End buffer", () => {
    const raw = serializePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      name: "custom_click_action",
      data: { id: "x" },
    });
    expect(raw.toString("hex")).toBe(customClickActionPayload("x", "00").toString("hex"));
  });

  test("resolves the shared packet definition and validates optional NBT", () => {
    const syntax = getPacketSyntax({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      name: "custom_click_action",
    });
    expect(syntax.ok).toBe(true);
    if (!syntax.ok) throw new Error(syntax.error.message);
    expect(syntax.syntax.fields.map((field) => [field.name, field.presence])).toEqual([
      ["id", "required"],
      ["nbt", "optional"],
    ]);

    const withoutPayload = validateAndEncodePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      name: "custom_click_action",
      data: { id: "x" },
    });
    expect(withoutPayload.ok).toBe(true);
    expect(withoutPayload.raw?.toString("hex")).toBe(
      customClickActionPayload("x", "00").toString("hex"),
    );

    const withPayload = validateAndEncodePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      name: "custom_click_action",
      data: {
        id: "donutorders:input_submit",
        nbt: { type: "compound", value: { input: { type: "string", value: "diamond" } } },
      },
    });
    expect(withPayload.ok).toBe(true);
    expect(withPayload.raw?.toString("hex")).toBe(
      customClickActionPayload(
        "donutorders:input_submit",
        "0a080005696e70757400076469616d6f6e6400",
      ).toString("hex"),
    );
  });

  test("decodes a length-prefixed NBT payload and an empty payload", () => {
    const withPayload = deserializePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      raw: customClickActionPayload(
        "donutorders:input_submit",
        "0a080005696e70757400076469616d6f6e6400",
      ),
    });
    expect(withPayload).toEqual({
      name: "custom_click_action",
      data: {
        id: "donutorders:input_submit",
        nbt: {
          type: "compound",
          value: { input: { type: "string", value: "diamond" } },
        },
      },
    });

    const withoutPayload = deserializePacket({
      version: VERSION,
      state: "play",
      direction: "outgoing",
      raw: customClickActionPayload("x", "00"),
    });
    expect(withoutPayload.name).toBe("custom_click_action");
    expect(withoutPayload.data).toEqual({ id: "x" });
  });
});

describe("1.21.11 bees item component protocol fix", () => {
  test("adds the entity type before each bee's NBT for 1.21.11 only", () => {
    const getBeesFields = (version: string): unknown => {
      const protocol = loadVersionData(version).protocol as {
        types?: { SlotComponent?: unknown };
      };
      const slotComponent = protocol.types?.SlotComponent as [
        string,
        Array<{ name?: string; type?: unknown }>,
      ];
      const dataField = slotComponent[1].find((entry) => entry.name === "data") as {
        type: [string, { fields: { bees: [string, Array<{ type: unknown }>] } }];
      };
      const beesArray = dataField.type[1].fields.bees[1][0]?.type as [
        string,
        { type: [string, Array<{ name?: string }>] },
      ];
      return beesArray[1].type[1].map((entry) => entry.name);
    };

    expect(getBeesFields("1.21.11")).toEqual([
      "entityType",
      "nbtData",
      "ticksInHive",
      "minTicksInHive",
    ]);
    expect(getBeesFields("1.21.10")).toEqual(["nbtData", "ticksInHive", "minTicksInHive"]);
  });

  test("decodes a bee entry with entity type, NBT, and hive ticks", () => {
    // window_items with one slot: itemCount 1, itemId 1379, one bees component:
    // one bee (entityType 11, {name:"bee"}, ticksInHive 5, minTicksInHive 600).
    const raw = Buffer.from("1201010101e30a01004b010b0a0800046e616d6500036265650005d80400", "hex");
    const decoded = deserializePacket({
      version: VERSION,
      state: "play",
      direction: "incoming",
      raw,
    });
    expect(decoded.name).toBe("window_items");
    const items = decoded.data.items as Array<{
      components: Array<{ type: string; data: { bees: Array<Record<string, unknown>> } }>;
    }>;
    expect(items[0]?.components[0]?.type).toBe("bees");
    expect(items[0]?.components[0]?.data.bees[0]).toEqual({
      entityType: 11,
      nbtData: {
        type: "compound",
        value: { name: { type: "string", value: "bee" } },
      },
      ticksInHive: 5,
      minTicksInHive: 600,
    });
  });
});
