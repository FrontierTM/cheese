import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  CODEC_MANIFEST_EXAMPLE,
  CODEC_MANIFEST_FORMAT,
  type CodecCount,
  type CodecFieldSpec,
  MAX_CODEC_MANIFEST_JSON_LENGTH,
  MAX_CUSTOM_CODECS,
  parseCodecManifestInput,
  readCodecDefinition,
  type StoredCustomCodec,
} from "@shared/codecs";
import type { PacketSummary } from "@shared/contracts/models";
import {
  customPayloadBytes,
  customPayloadChannel,
  formatCustomPayloadPacketName,
  isCustomPayloadPacketName,
  payloadBasePacketName,
  payloadIdentifierFromName,
  sanitizePayloadIdentifier,
  splitPayloadPacketName,
} from "@shared/protocol/customPayload";
import { evaluateSummaryQuery, parseSearchQuery } from "@shared/search";
import { AppService, type OutboundMessage } from "@/main/app/AppService";
import { BUILTIN_CODECS, CodecService, decodeWithBuiltinCodecs } from "@/main/codecs/codecService";
import { decodeCodecFields } from "@/main/codecs/decoder";
import {
  countDraftFields,
  createDraftField,
  draftFromCodec,
  draftToDefinition,
  draftToManifestJson,
  parseCountText,
  priorSiblingNames,
  splitDraftList,
  toggleOrderedValue,
} from "@/renderer/features/codecs/builder/codecDraft";
import { builderRowsToQuery, queryToBuilderRows } from "@/renderer/lib/search/searchUi";
import { computeCaptureStats, filterPacketGroups } from "@/renderer/lib/stats";
import { makeTempDir, waitUntil } from "../support/helpers";
import { registerTestResources, startBackendProxy } from "../support/testResources";

function varint(value: number): Buffer {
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

function mcesString(value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([varint(bytes.length), bytes]);
}

function definition(value: Record<string, unknown>) {
  const parsed = readCodecDefinition(value);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.codec;
}

function storedCustom(value: Record<string, unknown>, enabled = true): StoredCustomCodec {
  return { ...definition(value), enabled, createdAt: 1, updatedAt: 1 };
}

describe("custom payload packet naming", () => {
  test("appends the channel identifier to payload-bearing packet names", () => {
    const data = { channel: "minecraft:brand", data: Buffer.from([1, 2]) };
    expect(formatCustomPayloadPacketName("custom_payload", data)).toBe(
      "custom_payload|minecraft:brand",
    );
    expect(
      formatCustomPayloadPacketName("login_plugin_request", {
        messageId: 1,
        channel: "velocity:player_info",
        data: Buffer.alloc(0),
      }),
    ).toBe("login_plugin_request|velocity:player_info");
    expect(isCustomPayloadPacketName("custom_payload|minecraft:brand")).toBe(true);
    expect(isCustomPayloadPacketName("login_plugin_request|velocity:player_info")).toBe(true);
    expect(isCustomPayloadPacketName("keep_alive")).toBe(false);
    expect(customPayloadChannel(data)).toBe("minecraft:brand");
    expect(customPayloadBytes(data)).toEqual(Buffer.from([1, 2]));
  });

  test("leaves non-payloads, missing/empty channels, and the base name unchanged", () => {
    expect(formatCustomPayloadPacketName("keep_alive", { channel: "minecraft:brand" })).toBe(
      "keep_alive",
    );
    expect(formatCustomPayloadPacketName("custom_payload", { data: Buffer.alloc(0) })).toBe(
      "custom_payload",
    );
    expect(formatCustomPayloadPacketName("custom_payload", { channel: "" })).toBe("custom_payload");
    expect(formatCustomPayloadPacketName("custom_payload", { channel: "  \n " })).toBe(
      "custom_payload",
    );
    expect(formatCustomPayloadPacketName("custom_payload", null)).toBe("custom_payload");
  });

  test("sanitizes control characters, caps long channels, and is idempotent", () => {
    expect(formatCustomPayloadPacketName("custom_payload", { channel: " mymod:test\n" })).toBe(
      "custom_payload|mymod:test",
    );
    const long = "x".repeat(300);
    const enriched = formatCustomPayloadPacketName("custom_payload", { channel: long });
    expect(enriched.startsWith("custom_payload|")).toBe(true);
    expect(enriched.length).toBeLessThanOrEqual("custom_payload|".length + 160);
    expect(enriched.endsWith("…")).toBe(true);
    const emoji = sanitizePayloadIdentifier("😀".repeat(200));
    expect(emoji?.endsWith("…")).toBe(true);
    expect(Array.from(emoji ?? "").length).toBe(160);
    expect(emoji?.includes("\ufffd")).toBe(false);
    expect(
      formatCustomPayloadPacketName("custom_payload|minecraft:brand", {
        channel: "minecraft:brand",
      }),
    ).toBe("custom_payload|minecraft:brand");
  });

  test("splits identifiers that themselves contain a pipe", () => {
    expect(splitPayloadPacketName("custom_payload|FML|HS")).toEqual({
      baseName: "custom_payload",
      identifier: "FML|HS",
    });
    expect(payloadBasePacketName("custom_payload|FML|HS")).toBe("custom_payload");
    expect(payloadIdentifierFromName("custom_payload|FML|HS")).toBe("FML|HS");
    expect(payloadBasePacketName("map_chunk")).toBe("map_chunk");
    expect(payloadIdentifierFromName("map_chunk")).toBeNull();
  });
});

describe("codec builder draft", () => {
  test("round-trips a definition with composite fields through the draft model", () => {
    const original = definition({
      id: "example:composite",
      name: "Composite",
      description: "Nested builder round-trip",
      channels: ["example:composite", "example:alt"],
      states: ["play", "configuration"],
      directions: ["incoming"],
      versions: ["1.20.*"],
      fields: [
        { name: "version", type: "u8" },
        { name: "kind", type: "u8" },
        {
          name: "value",
          type: "switch",
          on: "kind",
          cases: {
            "1": { type: "string" },
            "2": {
              type: "struct",
              fields: [
                { name: "x", type: "i32", endian: "le" },
                { name: "flag", type: "bool" },
              ],
            },
          },
          default: { type: "u8" },
        },
        {
          name: "items",
          type: "array",
          count: "varint",
          of: {
            type: "struct",
            fields: [
              { name: "id", type: "uuid" },
              { name: "data", type: "bytes", count: "u16" },
            ],
          },
        },
        { name: "maybe", type: "optional", of: { type: "i16", endian: "le" } },
        { name: "tail", type: "rest" },
      ],
    });

    const draft = draftFromCodec(original);
    expect(draft.channelsText).toBe("example:composite, example:alt");
    expect(draft.versionsText).toBe("1.20.*");
    expect(countDraftFields(draft.fields)).toBe(15);
    const rebuilt = readCodecDefinition(draftToDefinition(draft));
    expect(rebuilt.ok).toBe(true);
    if (rebuilt.ok) expect(rebuilt.codec).toEqual(original);
  });

  test("builds a valid codec after editing metadata and nested fields", () => {
    const draft = draftFromCodec(
      definition({
        id: "example:edit",
        name: "Before",
        channels: ["example:edit"],
        fields: [{ name: "value", type: "u8" }],
      }),
    );
    draft.name = "After";
    draft.description = "Updated via builder";
    draft.channelsText = "example:edited, example:edited, example:extra";
    draft.states = ["configuration", "play"];
    draft.directions = ["outgoing"];
    draft.versionsText = "1.21.*";
    const struct = createDraftField("struct", "position");
    struct.fields = [
      { ...createDraftField("i32", "x"), endian: "le" },
      { ...createDraftField("i32", "y"), endian: "le" },
      createDraftField("bool", "onGround"),
    ];
    draft.fields = [createDraftField("u8", "kind"), struct];

    const parsed = readCodecDefinition(draftToDefinition(draft));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.codec).toMatchObject({
      id: "example:edit",
      name: "After",
      description: "Updated via builder",
      channels: ["example:edited", "example:extra"],
      states: ["configuration", "play"],
      directions: ["outgoing"],
      versions: ["1.21.*"],
    });
    expect(parsed.codec.fields[1]).toEqual({
      name: "position",
      type: "struct",
      fields: [
        { name: "x", type: "i32", endian: "le" },
        { name: "y", type: "i32", endian: "le" },
        { name: "onGround", type: "bool" },
      ],
    });

    const manifest = parseCodecManifestInput(draftToManifestJson(draft));
    expect(manifest.ok).toBe(true);
    if (manifest.ok) expect(readCodecDefinition(manifest.entries[0]).ok).toBe(true);
  });

  test("handles invalid drafts through shared validation and list helpers", () => {
    const empty = draftToDefinition({
      id: "bad id",
      name: "",
      description: "",
      channelsText: "",
      states: [],
      directions: [],
      versionsText: "",
      fields: [],
    });
    expect(readCodecDefinition(empty).ok).toBe(false);

    expect(parseCountText("16")).toBe(16);
    expect(parseCountText(" varint ")).toBe("varint");
    expect(parseCountText("")).toBe("" as CodecCount);
    expect(splitDraftList("a:b, c:d\n e:f ,, ")).toEqual(["a:b", "c:d", "e:f"]);
    expect(toggleOrderedValue(["play"], "login", ["handshaking", "login", "play"])).toEqual([
      "login",
      "play",
    ]);
    expect(toggleOrderedValue(["login", "play"], "play", ["login", "play"])).toEqual(["login"]);

    const first = createDraftField("u8", "kind");
    const second = createDraftField("u8", "kind");
    const third = createDraftField("u8", "value");
    third.name = "";
    expect(priorSiblingNames([first, second, third])).toEqual([[], ["kind"], ["kind", "kind"]]);

    const array = createDraftField("array", "items");
    expect(array.count).toBe("varint");
    expect(array.of?.type).toBe("u8");
    const bytes = createDraftField("bytes", "blob");
    expect(bytes.count).toBe("1");
    const struct = createDraftField("struct", "nested");
    expect(struct.fields).toHaveLength(1);
    expect(struct.fields[0]).toMatchObject({ name: "value", type: "u8" });
    expect(countDraftFields([struct])).toBe(2);
  });
});

describe("codec manifest validation", () => {
  test("normalizes a valid definition", () => {
    const codec = definition({
      id: "example:status",
      name: " Example status ",
      description: " A test codec ",
      channels: ["Example:Status", "example:status", "example:alt"],
      states: ["play", "configuration", "play"],
      directions: ["incoming"],
      versions: ["1.20.*"],
      fields: [{ name: "version", type: "u8" }],
    });
    expect(codec).toEqual({
      id: "example:status",
      name: "Example status",
      description: "A test codec",
      channels: ["Example:Status", "example:alt"],
      states: ["play", "configuration"],
      directions: ["incoming"],
      versions: ["1.20.*"],
      fields: [{ name: "version", type: "u8" }],
    });
  });

  test("rejects invalid ids, names, channels, and reserved namespaces", () => {
    const base = {
      id: "example:ok",
      name: "OK",
      channels: ["example:ok"],
      fields: [{ name: "x", type: "u8" }],
    };
    expect(readCodecDefinition({ ...base, id: "" }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, id: "bad id" }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, id: "builtin:mine" }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, name: "   " }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, channels: [] }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, channels: ["\n"] }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, states: ["sideways"] }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, directions: ["up"] }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, fields: [] }).ok).toBe(false);
  });

  test("validates composite fields, counts, switches, and depth", () => {
    const base = {
      id: "example:composite",
      name: "Composite",
      channels: ["example:composite"],
    };
    const ok = readCodecDefinition({
      ...base,
      fields: [
        { name: "kind", type: "u8" },
        {
          name: "value",
          type: "switch",
          on: "kind",
          cases: { "1": { type: "string" }, "2": { type: "rest" } },
          default: { type: "u8" },
        },
        {
          name: "items",
          type: "array",
          count: "varint",
          of: {
            type: "struct",
            fields: [
              { name: "id", type: "uuid" },
              { name: "data", type: "bytes", count: "u16" },
            ],
          },
        },
        { name: "maybe", type: "optional", of: { type: "i16", endian: "le" } },
      ],
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.codec.fields).toHaveLength(4);

    expect(readCodecDefinition({ ...base, fields: [{ name: "x", type: "nope" }] }).ok).toBe(false);
    expect(readCodecDefinition({ ...base, fields: [{ name: "x", type: "bytes" }] }).ok).toBe(false);
    expect(
      readCodecDefinition({ ...base, fields: [{ name: "x", type: "bytes", count: -1 }] }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [{ name: "x", type: "array", count: 1, of: { type: "string", name: "bad" } }],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [
          { name: "a", type: "u8" },
          { name: "a", type: "u8" },
        ],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [{ name: "x", type: "switch", on: "missing", cases: { "1": { type: "u8" } } }],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [{ name: "x", type: "array", count: 1, of: { type: "struct", fields: [] } }],
      }).ok,
    ).toBe(false);
  });

  test("the shipped example manifest is valid", () => {
    const parsed = parseCodecManifestInput(CODEC_MANIFEST_EXAMPLE);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.entries).toHaveLength(1);
    expect(readCodecDefinition(parsed.entries[0]).ok).toBe(true);
  });

  test("parses manifest envelopes and rejects malformed input", () => {
    const entry = {
      id: "example:a",
      name: "A",
      channels: ["a:b"],
      fields: [{ name: "x", type: "u8" }],
    };
    expect(parseCodecManifestInput({ format: CODEC_MANIFEST_FORMAT, codecs: [entry] })).toEqual({
      ok: true,
      entries: [entry],
    });
    expect(
      parseCodecManifestInput(JSON.stringify({ format: CODEC_MANIFEST_FORMAT, codecs: [entry] })),
    ).toEqual({
      ok: true,
      entries: [entry],
    });
    expect(parseCodecManifestInput([entry])).toEqual({ ok: true, entries: [entry] });
    expect(parseCodecManifestInput("not json").ok).toBe(false);
    expect(parseCodecManifestInput({ format: "other", codecs: [entry] }).ok).toBe(false);
    expect(parseCodecManifestInput({ format: CODEC_MANIFEST_FORMAT, codecs: [] }).ok).toBe(false);
    expect(parseCodecManifestInput({ format: CODEC_MANIFEST_FORMAT, codecs: "x" }).ok).toBe(false);
    expect(parseCodecManifestInput({ format: 123, codecs: [entry] }).ok).toBe(false);
    expect(parseCodecManifestInput(" ".repeat(MAX_CODEC_MANIFEST_JSON_LENGTH + 1)).ok).toBe(false);
  });

  test("rejects reserved field names and control characters", () => {
    const base = {
      id: "example:reserved",
      name: "Reserved",
      channels: ["example:reserved"],
    };
    expect(
      readCodecDefinition({
        ...base,
        fields: [{ name: "__proto__", type: "u8" }],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [{ name: "constructor", type: "u8" }],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        name: "Bad\u0000name",
        fields: [{ name: "x", type: "u8" }],
      }).ok,
    ).toBe(false);
    expect(
      readCodecDefinition({
        ...base,
        fields: [
          { name: "kind", type: "u8" },
          { name: "body", type: "switch", on: "kind", cases: { " 1": { type: "u8" } } },
        ],
      }).ok,
    ).toBe(false);
  });
});

describe("declarative codec decoder", () => {
  test("decodes primitives, arrays, bytes, cstrings, and rest", () => {
    const uuid = Buffer.from("00112233445566778899aabbccddeeff", "hex");
    const fields: CodecFieldSpec[] = [
      { name: "version", type: "u8" },
      { name: "short", type: "i16", endian: "le" },
      { name: "big", type: "i64" },
      { name: "count", type: "varint" },
      { name: "name", type: "string" },
      { name: "id", type: "uuid" },
      { name: "tags", type: "array", count: "varint", of: { type: "string" } },
      { name: "blob", type: "bytes", count: "u8" },
      { name: "label", type: "cstring" },
      { name: "tail", type: "rest" },
    ];
    const short = Buffer.alloc(2);
    short.writeInt16LE(-5, 0);
    const big = Buffer.alloc(8);
    big.writeBigInt64BE(-1234567890123n, 0);
    const payload = Buffer.concat([
      Buffer.from([7]),
      short,
      big,
      varint(300),
      mcesString("hello"),
      uuid,
      varint(2),
      mcesString("alpha"),
      mcesString("beta"),
      Buffer.from([3, 0xaa, 0xbb, 0xcc]),
      Buffer.from("label\0", "utf8"),
      Buffer.from([0xde, 0xad]),
    ]);
    const result = decodeCodecFields(fields, payload);
    expect(result).toEqual({
      ok: true,
      value: {
        version: 7,
        short: -5,
        big: "-1234567890123",
        count: 300,
        name: "hello",
        id: "00112233-4455-6677-8899-aabbccddeeff",
        tags: ["alpha", "beta"],
        blob: Buffer.from([0xaa, 0xbb, 0xcc]),
        label: "label",
        tail: Buffer.from([0xde, 0xad]),
      },
      consumed: payload.length,
      remaining: 0,
    });
  });

  test("supports switch, optional, nulList, bool, floats, and varints", () => {
    const fields: CodecFieldSpec[] = [
      { name: "kind", type: "u8" },
      {
        name: "value",
        type: "switch",
        on: "kind",
        cases: {
          "1": { type: "string" },
          "2": { type: "struct", fields: [{ name: "x", type: "i32", endian: "le" }] },
        },
        default: { type: "u8" },
      },
      { name: "flag", type: "bool" },
      { name: "maybe", type: "optional", of: { type: "f32" } },
      { name: "channels", type: "nulList" },
    ];
    const x = Buffer.alloc(4);
    x.writeInt32LE(1234, 0);
    const first = decodeCodecFields(
      fields,
      Buffer.concat([
        Buffer.from([1]),
        mcesString("hi"),
        Buffer.from([1]),
        Buffer.from([0]),
        Buffer.from("a:b\0c:d\0"),
      ]),
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.value).toEqual({
        kind: 1,
        value: "hi",
        flag: true,
        maybe: null,
        channels: ["a:b", "c:d"],
      });
    }
    const second = decodeCodecFields(
      fields,
      Buffer.concat([
        Buffer.from([2]),
        x,
        Buffer.from([0]),
        Buffer.from([1]),
        Buffer.from([0x40, 0, 0, 0]),
        Buffer.alloc(0),
      ]),
    );
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value.value).toEqual({ x: 1234 });
      expect(second.value.maybe).toBe(2);
      expect(second.value.channels).toEqual([]);
    }
    const fallback = decodeCodecFields(fields, Buffer.from([9, 42, 0, 0]));
    expect(fallback.ok).toBe(true);
    if (fallback.ok) expect(fallback.value.value).toBe(42);
  });

  test("decodes Java writeUTF strings including NUL and surrogate pairs", () => {
    const nul = Buffer.from([0, 2, 0xc0, 0x80]);
    expect(decodeCodecFields([{ name: "text", type: "utf" }], nul)).toMatchObject({
      ok: true,
      value: { text: "\u0000" },
    });
    const emoji = Buffer.from([0, 6, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80]);
    const result = decodeCodecFields([{ name: "text", type: "utf" }], emoji);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.text).toBe("😀");
    const invalid = decodeCodecFields([{ name: "text", type: "utf" }], Buffer.from([0, 1, 0xff]));
    expect(invalid.ok).toBe(false);
  });

  test("reports readable errors for truncation, limits, and bad VarInts", () => {
    const truncated = decodeCodecFields([{ name: "text", type: "string" }], Buffer.from([5, 0x61]));
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.error).toContain("text");
      expect(truncated.error).toContain("needs");
    }

    const tooMany = decodeCodecFields(
      [{ name: "items", type: "array", count: "varint", of: { type: "u8" } }],
      varint(4097),
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain("exceeds limit");

    const badVarInt = decodeCodecFields(
      [{ name: "n", type: "varint" }],
      Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]),
    );
    expect(badVarInt.ok).toBe(false);
    if (!badVarInt.ok) expect(badVarInt.error).toContain("VarInt");

    const hugeString = decodeCodecFields(
      [{ name: "text", type: "string" }],
      Buffer.concat([varint(2 * 1024 * 1024), Buffer.alloc(4)]),
    );
    expect(hugeString.ok).toBe(false);
    if (!hugeString.ok) expect(hugeString.error).toContain("exceeds limit");
  });
});

describe("codec service and built-ins", () => {
  test("built-in codecs decode brand/register/velocity channels and tolerate no match", () => {
    expect(BUILTIN_CODECS.length).toBeGreaterThanOrEqual(4);
    const brand = decodeWithBuiltinCodecs({
      channel: "minecraft:brand",
      data: mcesString("vanilla"),
      packetName: "custom_payload",
      state: "play",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(brand).toMatchObject({
      codec: {
        id: "builtin:minecraft-brand",
        source: "builtin",
        status: "ok",
        label: "Minecraft brand",
      },
      decoded: { brand: "vanilla" },
      consumedBytes: 8,
      remainingBytes: 0,
    });

    const register = decodeWithBuiltinCodecs({
      channel: "REGISTER",
      data: Buffer.from("mymod:one\0mymod:two\0", "utf8"),
      packetName: "custom_payload",
      state: "play",
      direction: "outgoing",
      version: "1.12.2",
    });
    expect(register?.decoded).toEqual({ channels: ["mymod:one", "mymod:two"] });

    const velocity = decodeWithBuiltinCodecs({
      channel: "velocity:player_info",
      data: Buffer.from([4, 0xaa, 0xbb]),
      packetName: "login_plugin_request",
      state: "login",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(velocity?.decoded).toEqual({ version: 4, body: Buffer.from([0xaa, 0xbb]) });

    expect(
      decodeWithBuiltinCodecs({
        channel: "unknown:channel",
        data: Buffer.alloc(0),
        packetName: "custom_payload",
        state: "play",
        direction: "incoming",
        version: "1.20.4",
      }),
    ).toBeNull();
  });

  test("matches state, direction, and version constraints, prefers custom, and reports errors", () => {
    const custom = storedCustom({
      id: "example:brand",
      name: "Custom brand",
      channels: ["minecraft:brand"],
      states: ["play"],
      directions: ["incoming"],
      versions: ["1.20.*"],
      fields: [
        { name: "length", type: "u8" },
        { name: "brand", type: "cstring" },
      ],
    });
    const service = new CodecService({ custom: [custom] });
    const match = service.decode({
      channel: "minecraft:brand",
      data: Buffer.concat([Buffer.from([8]), Buffer.from("mybrand\0", "utf8")]),
      packetName: "custom_payload",
      state: "play",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(match).toMatchObject({
      codec: { id: "example:brand", source: "custom", status: "ok" },
      decoded: { length: 8, brand: "mybrand" },
    });

    // Wrong context -> falls back to the built-in codec.
    const fallback = service.decode({
      channel: "minecraft:brand",
      data: mcesString("vanilla"),
      packetName: "custom_payload",
      state: "configuration",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(fallback?.codec.id).toBe("builtin:minecraft-brand");

    // Disabled custom codec is not used.
    service.setCustom([{ ...custom, enabled: false }]);
    const disabled = service.decode({
      channel: "minecraft:brand",
      data: mcesString("vanilla"),
      packetName: "custom_payload",
      state: "play",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(disabled?.codec.id).toBe("builtin:minecraft-brand");

    // Malformed custom body yields an error outcome rather than throwing.
    service.setCustom([custom]);
    const broken = service.decode({
      channel: "minecraft:brand",
      data: Buffer.alloc(0),
      packetName: "custom_payload",
      state: "play",
      direction: "incoming",
      version: "1.20.4",
    });
    expect(broken?.codec).toMatchObject({ id: "example:brand", status: "error" });
    expect(broken?.codec.error).toContain("needs");
    expect(broken?.decoded).toBeUndefined();
  });
});

describe("custom payload search and stats integration", () => {
  function hasNoErrors(query: string): boolean {
    return !parseSearchQuery(query).diagnostics.some((diagnostic) => diagnostic.kind === "error");
  }

  function summary(overrides: Partial<PacketSummary> = {}): PacketSummary {
    return {
      id: 1,
      sessionId: 1,
      direction: "incoming",
      state: "play",
      version: "1.20.4",
      packetId: 0x18,
      name: "custom_payload|minecraft:brand",
      channel: "minecraft:brand",
      codec: {
        id: "builtin:minecraft-brand",
        label: "Minecraft brand",
        source: "builtin",
        status: "ok",
      },
      provenance: { kind: "relayed" },
      length: 12,
      timestamp: 1,
      ...overrides,
    };
  }

  test("stats group distinct channels separately and their filter finds the identifier", () => {
    const stats = computeCaptureStats([
      summary({
        id: 1,
        name: "custom_payload|minecraft:brand",
        channel: "minecraft:brand",
        length: 10,
      }),
      summary({ id: 2, name: "custom_payload|mymod:state", channel: "mymod:state", length: 20 }),
      summary({
        id: 3,
        state: "configuration",
        name: "custom_payload|mymod:state",
        channel: "mymod:state",
        length: 30,
      }),
    ]);
    expect(stats.incoming.groups.map((group) => `${group.state}:${group.name}`).sort()).toEqual([
      "configuration:custom_payload|mymod:state",
      "play:custom_payload|minecraft:brand",
      "play:custom_payload|mymod:state",
    ]);
    expect(filterPacketGroups(stats.incoming.groups, "mymod:state")).toHaveLength(2);
  });

  test("filter builder round-trips custom payload channel conditions", () => {
    const converted = queryToBuilderRows("channel:mymod:* dir:in");
    expect(converted?.rows[0]).toMatchObject({ field: "channel", value: "mymod:*" });
    const query = builderRowsToQuery(converted!.rows, converted!.join);
    expect(query).toBe("channel:mymod:* AND dir:in");
    expect(hasNoErrors(query)).toBe(true);
    expect(evaluateSummaryQuery(parseSearchQuery(query), summary({ channel: "mymod:state" }))).toBe(
      true,
    );
  });

  test("search matches enriched names, base packet names, channels, and codec labels", () => {
    const packet = summary();
    const matches = (query: string) => evaluateSummaryQuery(parseSearchQuery(query), packet);
    expect(matches("packet:custom_payload")).toBe(true);
    expect(matches("packet:custom_payload|minecraft:brand")).toBe(true);
    expect(matches("packet:custom_payload|other")).toBe(false);
    expect(matches('packet:"custom_payload|minecraft:brand"')).toBe(true);
    expect(matches("packet:custom_payload*")).toBe(true);
    expect(matches("channel:minecraft:brand")).toBe(true);
    expect(matches("channel:minecraft:*")).toBe(true);
    expect(matches("channel:/^minecraft:/")).toBe(true);
    expect(matches("channel:other:brand")).toBe(false);
    expect(matches("minecraft:brand")).toBe(true);
    expect(matches("codec-label")).toBe(false);
    expect(matches("Minecraft brand")).toBe(true);
    expect(
      evaluateSummaryQuery(
        parseSearchQuery("channel:fallback:channel"),
        summary({ name: "custom_payload|fallback:channel", channel: undefined }),
      ),
    ).toBe(true);
  });
});

describe("AppService codec persistence and live capture", () => {
  const { cleanups, backends } = registerTestResources(30);

  function setupApp() {
    const root = makeTempDir("codecs");
    cleanups.push(root);
    const dataDir = join(root, "data");
    const outbound: OutboundMessage[] = [];
    const service = new AppService({
      dataDir,
      downloadsDir: join(root, "downloads"),
      emit: (message) => outbound.push(message),
      now: () => 1_700_000_000_000,
      joinServerFactory: () => ({
        join(_token, _profile, _serverId, _secret, _publicKey, callback) {
          callback(null);
        },
      }),
    });
    return { root, dataDir, outbound, service };
  }

  const manifest = (codecs: unknown[]) => JSON.stringify({ format: CODEC_MANIFEST_FORMAT, codecs });

  test("imports, updates, toggles, deletes, and persists custom codecs", () => {
    const { service, dataDir } = setupApp();
    expect(service.getBootstrap().codecs.map((codec) => codec.id)).toContain(
      "builtin:minecraft-brand",
    );

    const invalid = service.importCodecs("not json", "merge");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_codec");

    const first = service.importCodecs(
      manifest([
        {
          id: "example:status",
          name: "Example status",
          channels: ["example:status"],
          fields: [{ name: "version", type: "u8" }],
        },
        {
          id: "builtin:minecraft-brand",
          name: "Reserved",
          channels: ["x:y"],
          fields: [{ name: "a", type: "u8" }],
        },
        { id: "bad id", name: "Bad", channels: ["x:y"], fields: [{ name: "a", type: "u8" }] },
      ]),
      "merge",
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.imported).toBe(1);
    expect(first.data.skipped).toHaveLength(2);
    expect(first.data.codecs.find((codec) => codec.id === "example:status")).toMatchObject({
      source: "custom",
      enabled: true,
      builtin: false,
    });

    const toggled = service.setCodecEnabled("example:status", false);
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.data.codecs.find((codec) => codec.id === "example:status")?.enabled).toBe(
        false,
      );
    }
    expect(service.setCodecEnabled("builtin:minecraft-brand", false).ok).toBe(false);
    expect(service.deleteCodec("builtin:minecraft-brand").ok).toBe(false);

    // Merge updates the definition while preserving the disabled flag.
    const updated = service.importCodecs(
      manifest([
        {
          id: "example:status",
          name: "Example status v2",
          channels: ["example:status"],
          fields: [{ name: "version", type: "u16" }],
        },
      ]),
      "merge",
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      const codec = updated.data.codecs.find((entry) => entry.id === "example:status");
      expect(codec?.name).toBe("Example status v2");
      expect(codec?.enabled).toBe(false);
    }

    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
    });
    expect(
      reloaded.getBootstrap().codecs.find((codec) => codec.id === "example:status")?.enabled,
    ).toBe(false);

    const replaced = service.importCodecs(
      manifest([
        {
          id: "example:other",
          name: "Other",
          channels: ["example:other"],
          fields: [{ name: "value", type: "i32" }],
        },
      ]),
      "replace",
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      const customIds = replaced.data.codecs
        .filter((codec) => codec.source === "custom")
        .map((codec) => codec.id);
      expect(customIds).toEqual(["example:other"]);
    }

    const deleted = service.deleteCodec("example:other");
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.data.codecs.some((codec) => codec.source === "custom")).toBe(false);
    }
    expect(service.deleteCodec("example:other").ok).toBe(false);
  });

  test("creates, edits, validates, and persists builder codecs", () => {
    const { service, dataDir } = setupApp();
    const builderCodec = {
      id: "example:built",
      name: "Built",
      description: "Built in the builder",
      channels: ["example:built"],
      states: ["play"],
      directions: ["incoming"],
      versions: ["1.20.*"],
      fields: [
        { name: "kind", type: "u8" },
        {
          name: "value",
          type: "switch",
          on: "kind",
          cases: { "1": { type: "string" } },
          default: { type: "u8" },
        },
      ],
    };

    const invalid = service.saveCodec({ ...builderCodec, id: "bad id" }, null);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_codec");
    const reserved = service.saveCodec({ ...builderCodec, id: "builtin:mine" }, null);
    expect(reserved.ok).toBe(false);
    if (!reserved.ok) expect(reserved.error.code).toBe("invalid_codec");

    const created = service.saveCodec(builderCodec, null);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.codec).toMatchObject({
      id: "example:built",
      name: "Built",
      source: "custom",
      enabled: true,
      builtin: false,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const duplicate = service.saveCodec(builderCodec, null);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe("codec_exists");

    expect(service.setCodecEnabled("example:built", false).ok).toBe(true);
    const edited = service.saveCodec(
      {
        ...builderCodec,
        id: "example:built_v2",
        name: "Built v2",
        states: [],
        fields: [{ name: "count", type: "u16", endian: "le" }],
      },
      "example:built",
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.data.codec).toMatchObject({
      id: "example:built_v2",
      name: "Built v2",
      source: "custom",
      enabled: false,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      states: [],
      fields: [{ name: "count", type: "u16", endian: "le" }],
    });
    expect(edited.data.codecs.some((codec) => codec.id === "example:built")).toBe(false);
    expect(edited.data.codecs.find((codec) => codec.id === "example:built_v2")?.enabled).toBe(
      false,
    );

    const missing = service.saveCodec(builderCodec, "example:missing");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("codec_not_found");
    const badOriginal = service.saveCodec(builderCodec, 42);
    expect(badOriginal.ok).toBe(false);
    if (!badOriginal.ok) expect(badOriginal.error.code).toBe("invalid_codec");

    expect(
      service.importCodecs(
        manifest([
          {
            id: "example:other",
            name: "Other",
            channels: ["example:other"],
            fields: [{ name: "v", type: "u8" }],
          },
        ]),
        "merge",
      ).ok,
    ).toBe(true);
    const collision = service.saveCodec(
      { ...builderCodec, id: "example:other" },
      "example:built_v2",
    );
    expect(collision.ok).toBe(false);
    if (!collision.ok) expect(collision.error.code).toBe("codec_exists");
    const builtinEdit = service.saveCodec(
      { ...builderCodec, id: "builtin:minecraft-brand" },
      "example:built_v2",
    );
    expect(builtinEdit.ok).toBe(false);
    if (!builtinEdit.ok) expect(builtinEdit.error.code).toBe("invalid_codec");

    const reloaded = new AppService({
      dataDir,
      downloadsDir: join(dataDir, "..", "downloads"),
      emit: () => undefined,
    });
    const persisted = reloaded
      .getBootstrap()
      .codecs.find((codec) => codec.id === "example:built_v2");
    expect(persisted).toMatchObject({ name: "Built v2", enabled: false, source: "custom" });
    expect(reloaded.getBootstrap().codecs.some((codec) => codec.id === "example:built")).toBe(
      false,
    );
  });

  test("respects the custom codec limit", () => {
    const { service } = setupApp();
    const entries = Array.from({ length: MAX_CUSTOM_CODECS }, (_, index) => ({
      id: `example:c${index}`,
      name: `Codec ${index}`,
      channels: [`example:c${index}`],
      fields: [{ name: "v", type: "u8" }],
    }));
    expect(service.importCodecs(manifest(entries), "merge").ok).toBe(true);
    const extra = service.importCodecs(
      manifest([
        {
          id: "example:extra",
          name: "Extra",
          channels: ["example:extra"],
          fields: [{ name: "v", type: "u8" }],
        },
      ]),
      "merge",
    );
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.error.code).toBe("no_valid_codecs");

    const builtExtra = service.saveCodec(
      {
        id: "example:built_extra",
        name: "Built extra",
        channels: ["example:built_extra"],
        fields: [{ name: "v", type: "u8" }],
      },
      null,
    );
    expect(builtExtra.ok).toBe(false);
    if (!builtExtra.ok) expect(builtExtra.error.code).toBe("codec_limit");
    const editedAtLimit = service.saveCodec(
      {
        id: "example:c0",
        name: "Codec 0 edited",
        channels: ["example:c0"],
        fields: [{ name: "v", type: "u16" }],
      },
      "example:c0",
    );
    expect(editedAtLimit.ok).toBe(true);
    if (editedAtLimit.ok) expect(editedAtLimit.data.codec.name).toBe("Codec 0 edited");
  });

  test("names and decodes built-in and custom payloads through a live proxy session", async () => {
    const { service, outbound } = setupApp();
    const account = service.addOfflineAccount("Tester");
    if (!account.ok) throw new Error("account setup failed");

    const imported = service.importCodecs(
      manifest([
        {
          id: "example:status",
          name: "Example status",
          channels: ["example:status"],
          states: ["play"],
          fields: [
            { name: "version", type: "u8" },
            { name: "name", type: "string" },
          ],
        },
      ]),
      "merge",
    );
    expect(imported.ok).toBe(true);

    const { client, serverClient } = await startBackendProxy({ service, openBackends: backends });

    const writer = serverClient as unknown as { write(name: string, data: unknown): void };
    writer.write("custom_payload", {
      channel: "minecraft:brand",
      data: mcesString("vanilla"),
    });
    writer.write("custom_payload", {
      channel: "example:status",
      data: Buffer.concat([Buffer.from([3]), mcesString("Aqua")]),
    });

    await waitUntil(
      () =>
        outbound.some(
          (message) =>
            message.type === "packetsAdded" &&
            message.payload.packets.some(
              (packet) => packet.name === "custom_payload|example:status",
            ),
        ),
      8000,
      "custom payload captures",
    );

    const added = outbound
      .filter((message) => message.type === "packetsAdded")
      .flatMap((message) => (message.type === "packetsAdded" ? message.payload.packets : []));
    const brand = added.find((packet) => packet.name === "custom_payload|minecraft:brand");
    const custom = added.find((packet) => packet.name === "custom_payload|example:status");
    expect(brand).toMatchObject({
      channel: "minecraft:brand",
      codec: { id: "builtin:minecraft-brand", status: "ok", source: "builtin" },
    });
    expect(custom).toMatchObject({
      channel: "example:status",
      codec: { id: "example:status", status: "ok", source: "custom", label: "Example status" },
    });

    const brandDetail = service.getPacketDetail(brand!.id);
    expect(brandDetail.ok).toBe(true);
    if (brandDetail.ok) {
      expect(brandDetail.data.detail?.preview.json).toContain('"brand": "vanilla"');
      expect(brandDetail.data.detail?.preview.json).toContain("minecraft:brand");
    }
    const customDetail = service.getPacketDetail(custom!.id);
    expect(customDetail.ok).toBe(true);
    if (customDetail.ok) {
      expect(customDetail.data.detail?.preview.json).toContain('"name": "Aqua"');
      expect(customDetail.data.detail?.preview.json).toContain('"consumedBytes": 6');
    }

    const byChannel = service.searchPackets("channel:example:status");
    expect(byChannel.ok).toBe(true);
    if (byChannel.ok) expect(byChannel.data.matches.map((match) => match.id)).toContain(custom!.id);
    const byBaseName = service.searchPackets("packet:custom_payload");
    expect(byBaseName.ok).toBe(true);
    if (byBaseName.ok) {
      expect(byBaseName.data.matches.map((match) => match.id)).toEqual(
        expect.arrayContaining([brand!.id, custom!.id]),
      );
    }
    const byDecodedJson = service.searchPackets("json:Aqua");
    expect(byDecodedJson.ok).toBe(true);
    if (byDecodedJson.ok) {
      expect(byDecodedJson.data.matches.map((match) => match.id)).toContain(custom!.id);
    }

    client.end();
    await service.stopListening();
    await service.dispose();
  });
});
