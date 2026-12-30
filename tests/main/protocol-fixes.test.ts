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
