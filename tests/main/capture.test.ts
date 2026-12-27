import { describe, expect, test } from "bun:test";
import type { PacketProvenance } from "@shared/contracts/models";
import { PacketStore, type PacketStoreEvent } from "@/main/capture/PacketStore";
import {
  buildPacketPreview,
  formatFullHex,
  formatFullJson,
  formatHexDump,
  formatJson,
  formatPacketSize,
  formatRowPreview,
  formatRowPreviewHex,
  formatStrings,
  PREVIEW_LIMIT_BYTES,
  ROW_PREVIEW_MAX_CHARS,
  toJsonSafe,
} from "@/main/capture/preview/formatters";
import type { CaptureRecordInput } from "@/main/proxy/ProxySession";
import { captureConsoleWarnings } from "../support/helpers";

function record(overrides: Partial<CaptureRecordInput> = {}): CaptureRecordInput {
  return {
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x21,
    name: "keep_alive",
    data: { keepAliveId: 42n },
    raw: Buffer.from([0x21, 0x00, 0x2a]),
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

describe("packet formatters", () => {
  test("formats a hex dump with offsets and ASCII", () => {
    const raw = Buffer.from("Hello, Cheese!\u0000\u0001", "latin1");
    const dump = formatHexDump(raw);
    expect(dump.truncated).toBe(false);
    expect(dump.text).toContain("00000000");
    expect(dump.text).toContain("48 65 6c 6c 6f 2c 20 43");
    expect(dump.text).toContain("|Hello, Cheese!..|");
  });

  test("truncates previews without losing valid UTF-8", () => {
    const raw = Buffer.alloc(100, 0x41);
    const dump = formatHexDump(raw, 32);
    expect(dump.truncated).toBe(true);
    expect(dump.text.split("\n")).toHaveLength(2);

    const json = formatJson({ text: "é".repeat(100) }, 50);
    expect(json.truncated).toBe(true);
    expect(json.text).not.toContain("\uFFFD");
  });

  test("replaces non-printable bytes and wraps strings at 100 chars", () => {
    const raw = Buffer.alloc(205, 0x41);
    raw[3] = 0x00;
    raw[5] = 0xff;
    const strings = formatStrings(raw);
    expect(strings.truncated).toBe(false);
    const lines = strings.text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveLength(100);
    expect(lines[0]?.slice(0, 6)).toBe("AAA.A.");
    expect(lines[2]).toHaveLength(5);
  });

  test("turns BigInt and Buffers into JSON-safe values", () => {
    const value = toJsonSafe({
      big: 9007199254740993n,
      bytes: Buffer.from([1, 2, 3]),
      nested: [1n, undefined],
    }) as Record<string, unknown>;
    expect(value.big).toBe("9007199254740993");
    expect(value.bytes).toBe("0x010203");
    expect(value.nested).toEqual(["1", null]);
  });

  test("handles circular structures and sizes", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(formatJson(circular).text).toContain("[Circular]");
    expect(formatPacketSize(512)).toBe("512 B");
    expect(formatPacketSize(2048)).toBe("2.0 KB");
    expect(formatPacketSize(5 * 1024 * 1024)).toBe("5.00 MB");
  });

  test("sanitizes self-referential collections, shared references, and invalid dates", () => {
    const map = new Map<string, unknown>([["a", 1]]);
    map.set("self", map);
    const set = new Set<unknown>([1]);
    set.add(set);
    const shared = { value: 7 };
    const sanitized = toJsonSafe({
      map,
      set,
      date: new Date(Number.NaN),
      left: shared,
      right: shared,
    }) as Record<string, unknown>;
    expect(sanitized.map).toEqual({ a: 1, self: "[Circular]" });
    expect(sanitized.set).toEqual([1, "[Circular]"]);
    expect(sanitized.date).toBe("Invalid Date");
    expect(sanitized.left).toEqual({ value: 7 });
    expect(sanitized.right).toEqual({ value: 7 });
  });

  test("builds combined previews with truncation flags", () => {
    const raw = Buffer.alloc(70_000, 0x41);
    const preview = buildPacketPreview(raw, { ok: true });
    expect(preview.hexTruncated).toBe(true);
    expect(preview.stringsTruncated).toBe(true);
    expect(preview.jsonTruncated).toBe(false);
    expect(preview.rawHex).toHaveLength(64 * 1024 * 2);
  });

  test("caps hex and JSON previews at 64 KiB", () => {
    expect(PREVIEW_LIMIT_BYTES).toBe(64 * 1024);
    expect(formatHexDump(Buffer.alloc(PREVIEW_LIMIT_BYTES, 0x41)).truncated).toBe(false);
    expect(formatHexDump(Buffer.alloc(PREVIEW_LIMIT_BYTES + 1, 0x41)).truncated).toBe(true);
    expect(formatJson("x".repeat(PREVIEW_LIMIT_BYTES - 2)).truncated).toBe(false);
    expect(formatJson("x".repeat(PREVIEW_LIMIT_BYTES - 1)).truncated).toBe(true);
  });

  test("offers complete JSON on demand when the preview is truncated", () => {
    const data = {
      rows: Array.from({ length: 3000 }, (_, index) => ({
        index,
        label: `row-${index}`,
      })),
    };
    const preview = formatJson(data);
    expect(preview.truncated).toBe(true);
    expect(() => JSON.parse(preview.text)).toThrow();

    const full = formatFullJson(data);
    expect(full.length).toBeGreaterThan(64 * 1024);
    expect(JSON.parse(full)).toEqual(data);
  });

  test("offers complete hex bytes on demand when the preview is truncated", () => {
    const raw = Buffer.alloc(70_000);
    for (let index = 0; index < raw.length; index += 1) raw[index] = index % 251;
    const preview = buildPacketPreview(raw, { ok: true });
    expect(preview.hexTruncated).toBe(true);
    expect(preview.rawHex).toHaveLength(64 * 1024 * 2);

    const full = formatFullHex(raw);
    expect(full.byteLength).toBe(raw.length);
    expect(full.rawHex).toBe(raw.toString("hex"));
    expect(full.rawHex).toHaveLength(raw.length * 2);
    expect(full.hexDump.split("\n")).toHaveLength(Math.ceil(raw.length / 16));
    expect(full.hexDump.length).toBeGreaterThan(preview.hexDump.length);
  });
});

describe("row previews", () => {
  test("formats compact JSON-style summaries of decoded fields", () => {
    expect(
      formatRowPreview({
        protocolVersion: 765,
        serverHost: "localhost",
        serverPort: 25565,
        nextState: 2,
      }),
    ).toBe('{"protocolVersion":765,"serverHost":"localhost","serverPort":25565,"nextState":2}');
    expect(formatRowPreview({ x: 1.2000000476837158, y: 64, z: -1.2346, onGround: true })).toBe(
      '{"x":1.2,"y":64,"z":-1.235,"onGround":true}',
    );
    expect(formatRowPreview({ keepAliveId: 4321n })).toBe('{"keepAliveId":"4321"}');
    expect(formatRowPreview({ text: "line1\nline2", value: undefined })).toBe(
      '{"text":"line1\\nline2"}',
    );
  });

  test("sanitizes buffers, typed arrays, dates, maps, sets, and cycles", () => {
    expect(formatRowPreview({ data: Buffer.from([1, 2, 3]) })).toBe('{"data":"0x010203"}');
    expect(formatRowPreview(Buffer.alloc(4096, 0xab))).toBe('"0xabababababababab… (4096 bytes)"');
    expect(formatRowPreview(new Date("2026-12-25T00:00:00.000Z"))).toBe(
      '"2026-12-25T00:00:00.000Z"',
    );
    expect(formatRowPreview({ map: new Map([["a", 1]]), set: new Set([1, 2, 3, 4]) })).toBe(
      '{"map":{"a":1},"set":[1,2,3,…]}',
    );
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(formatRowPreview(circular)).toBe('{"a":1,"self":"[Circular]"}');
  });

  test("truncates long strings, deep nesting, many keys, and arrays within the preview cap", () => {
    expect(formatRowPreview({ text: "x".repeat(80) })).toBe(`{"text":"${"x".repeat(32)}…"}`);
    expect(formatRowPreview({ nested: { deep: { deeper: { a: 1 } } } })).toBe(
      '{"nested":{"deep":{"deeper":{…}}}}',
    );
    expect(formatRowPreview({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9 })).toBe(
      '{"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8,…}',
    );
    expect(formatRowPreview({ rows: Array.from({ length: 100 }, (_, index) => index) })).toBe(
      '{"rows":[0,1,2,…]}',
    );
    expect(formatRowPreview({ message: "\u2028separator" })).toBe('{"message":" separator"}');
  });

  test("omits codec metadata when a decoded payload is present and renders empties as {}", () => {
    expect(
      formatRowPreview({
        channel: "minecraft:brand",
        data: Buffer.from([1, 2, 3]),
        decoded: { brand: "vanilla" },
        codec: {
          id: "builtin:minecraft-brand",
          label: "Minecraft brand",
          source: "builtin",
          status: "ok",
        },
      }),
    ).toBe('{"channel":"minecraft:brand","data":"0x010203","decoded":{"brand":"vanilla"}}');
    expect(formatRowPreview({})).toBe("{}");
    expect(formatRowPreview([])).toBe("{}");
    expect(formatRowPreview(null)).toBe("{}");
    expect(formatRowPreview(undefined)).toBe("{}");
    expect(formatRowPreview({ skipped: undefined })).toBe("{}");
  });

  test("formats invalid packet previews as bounded raw payload hex", () => {
    expect(formatRowPreviewHex(Buffer.from([0xde, 0xad, 0xbe, 0xef]))).toBe("0xdeadbeef");
    const raw = Buffer.alloc(200, 0xab);
    const preview = formatRowPreviewHex(raw);
    expect(preview.length).toBeLessThanOrEqual(ROW_PREVIEW_MAX_CHARS);
    expect(preview).toStartWith("0xabab");
    expect(preview).toEndWith("…");
    expect((preview.length - 3) % 2).toBe(0);
  });

  test("keeps huge payloads bounded and never throws", () => {
    const giant = {
      items: Array.from({ length: 100_000 }, (_, index) => ({
        index,
        label: `item-${index}`,
        data: Buffer.alloc(32, index % 251),
      })),
    };
    const started = performance.now();
    const preview = formatRowPreview(giant);
    expect(preview.length).toBeLessThanOrEqual(ROW_PREVIEW_MAX_CHARS);
    expect(preview).toStartWith('{"items":[{"index":0,"label":"item-0"');
    expect(preview).toEndWith("…]}");
    expect(performance.now() - started).toBeLessThan(100);

    expect(formatRowPreview([1, "two", { three: 3 }])).toBe('[1,"two",{"three":3}]');
    expect(formatRowPreview(new Map([["a", 1]]))).toBe('{"a":1}');
    expect(formatRowPreview(new Set([1, 2, 3, 4]))).toBe("[1,2,3,…]");

    const unreadable = Object.defineProperty({}, "value", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(formatRowPreview(unreadable)).toBe('{"value":"[unreadable]"}');
    expect(() => formatRowPreview(Symbol("x"))).not.toThrow();
    expect(
      formatRowPreview(
        new Proxy(
          {},
          {
            ownKeys() {
              throw new Error("no keys");
            },
          },
        ),
      ),
    ).toBe("{}");
  });
});

describe("PacketStore", () => {
  test("assigns sequence IDs and batches additions", async () => {
    const events: PacketStoreEvent[] = [];
    const store = new PacketStore({ batchDelayMs: 5, onEvent: (e) => events.push(e) });
    const first = store.add(record());
    const second = store.add(record({ packetId: 0x00, name: "chat" }));
    expect(first.id).toBe(1);
    expect(second.id).toBe(2);
    expect(events).toHaveLength(0);

    store.flush();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("added");
    if (events[0]?.type === "added") {
      expect(events[0].packets.map((p) => p.name)).toEqual(["keep_alive", "chat"]);
    }
    const detail = captureConsoleWarnings((warnings) => {
      const result = store.getDetail(1);
      expect(warnings.some((line) => line.includes("Re-encoded keep_alive differs"))).toBe(true);
      return result;
    });
    expect(detail?.preview.json).toContain("42");
    expect(store.getRaw(1)?.raw.equals(record().raw)).toBe(true);
    expect(store.getRowPreview(1)).toBe("0x21002a");
    expect(store.getRowPreview(999)).toBeNull();
    expect(store.getRowPreviews([1, 2, 999])).toEqual([
      { id: 1, dataPreview: "0x21002a" },
      { id: 2, dataPreview: '{"keepAliveId":"42"}' },
    ]);
    expect(store.getSummary(1)).not.toHaveProperty("rowPreview");
    store.dispose();
  });

  test("records packet provenance and defaults omitted records to relayed", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const relayed = store.add(record());
    expect(relayed.provenance).toEqual({ kind: "relayed" });

    const generated = store.add(
      record({
        name: "login_start",
        provenance: { kind: "proxy_generated", reason: "login_start" },
      }),
    );
    const expected: PacketProvenance = { kind: "proxy_generated", reason: "login_start" };
    expect(generated.provenance).toEqual(expected);
    expect(store.getSummary(generated.id)?.provenance).toEqual(expected);
    const detail = captureConsoleWarnings((warnings) => {
      const result = store.getDetail(generated.id);
      expect(warnings.some((line) => line.includes("Re-encoded login_start differs"))).toBe(true);
      return result;
    });
    expect(detail?.provenance).toEqual(expected);
    expect(store.getRaw(generated.id)?.summary.provenance).toEqual(expected);
    expect(store.getSummaries().map((packet) => packet.provenance)).toEqual([
      { kind: "relayed" },
      expected,
    ]);
    store.dispose();
  });

  test("computes row previews lazily, caches them, and keeps empty previews", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const added = store.add(record({ data: { keepAliveId: 7n } }));
    const stored = store.getStored(added.id);
    expect(stored).toBeDefined();
    expect(stored!.rowPreviewResolved).toBeUndefined();

    expect(store.getRowPreviews([added.id])).toEqual([
      { id: added.id, dataPreview: '{"keepAliveId":"7"}' },
    ]);
    expect(stored!.rowPreviewResolved).toBe(true);

    // The preview is cached per stored packet and released with eviction.
    stored!.data = { keepAliveId: 99n };
    expect(store.getRowPreview(added.id)).toBe('{"keepAliveId":"7"}');
    expect(store.getSummary(added.id)).not.toHaveProperty("rowPreviewResolved");

    const empty = store.add(record({ data: {} }));
    expect(store.getRowPreviews([empty.id])).toEqual([{ id: empty.id, dataPreview: "{}" }]);
    store.clear();
    expect(store.getRowPreviews([added.id])).toEqual([]);
    store.dispose();
  });

  test("uses raw payload hex for invalid row previews, including lazily detected invalid packets", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const raw = Buffer.from([0x21, 0xaa, 0xbb]);
    const invalid = store.add(
      record({
        validity: "invalid",
        diagnostic: "malformed packet body",
        data: { invalid: true, diagnostic: "malformed packet body", rawLength: raw.length },
        raw,
      }),
    );
    expect(store.getRowPreviews([invalid.id])).toEqual([
      { id: invalid.id, dataPreview: "0x21aabb" },
    ]);

    const mismatched = store.add(record());
    expect(store.getRowPreview(mismatched.id)).toBe('{"keepAliveId":"42"}');
    const validation = captureConsoleWarnings((warnings) => {
      const result = store.getValidation(mismatched.id);
      expect(warnings.some((line) => line.includes("Re-encoded keep_alive differs"))).toBe(true);
      return result;
    });
    expect(validation?.validity).toBe("invalid");
    expect(store.getRowPreview(mismatched.id)).toBe("0x21002a");
    expect(store.getSummary(mismatched.id)?.validity).toBeUndefined();
    store.dispose();
  });

  test("keeps all packets by default without packet-count or byte limits", () => {
    const store = new PacketStore({ batchDelayMs: 1000 });
    const raw = Buffer.from([0x00]);
    for (let index = 0; index < 10_001; index += 1) {
      store.add(record({ raw, data: {} }));
    }
    expect(store.size).toBe(10_001);
    expect(store.getSummary(1)?.id).toBe(1);
    expect(store.getSummary(10_001)?.id).toBe(10_001);
    store.dispose();

    const largeStore = new PacketStore({ batchDelayMs: 1000 });
    const megabyte = Buffer.alloc(1024 * 1024, 0x41);
    for (let index = 0; index < 65; index += 1) {
      largeStore.add(record({ raw: megabyte, data: {} }));
    }
    expect(largeStore.size).toBe(65);
    expect(largeStore.bytes).toBe(65 * 1024 * 1024);
    expect(largeStore.getSummary(1)?.id).toBe(1);
    largeStore.dispose();
  });

  test("evicts the oldest packets when the packet or byte budget is exceeded", () => {
    const events: PacketStoreEvent[] = [];
    const store = new PacketStore({
      maxPackets: 2,
      batchDelayMs: 1000,
      onEvent: (e) => events.push(e),
    });
    store.add(record());
    store.add(record());
    store.add(record());
    expect(store.getSummaries().map((p) => p.id)).toEqual([2, 3]);
    store.flush();
    const removed = events.find((event) => event.type === "removed");
    expect(removed?.type === "removed" && removed.ids).toEqual([1]);
    expect(removed?.type === "removed" && removed.reason).toBe("evicted");
    store.dispose();

    const byteStore = new PacketStore({ maxBytes: 5, batchDelayMs: 1000 });
    byteStore.add(record({ id: 0 } as Partial<CaptureRecordInput>));
    byteStore.add(record({ raw: Buffer.from([1, 2, 3, 4]) }));
    expect(byteStore.getSummaries()).toHaveLength(1);
    expect(byteStore.size).toBe(1);
    byteStore.dispose();
  });

  test("deletes, clears and bumps the generation without reusing IDs", () => {
    const events: PacketStoreEvent[] = [];
    const store = new PacketStore({ batchDelayMs: 1000, onEvent: (e) => events.push(e) });
    store.add(record());
    store.add(record());
    store.add(record());

    expect(store.delete(2)).toBe(true);
    expect(store.delete(999)).toBe(false);
    expect(store.getSummary(2)).toBeUndefined();

    const cleared = store.clear();
    expect(cleared).toBe(2);
    expect(store.getSummaries()).toHaveLength(0);
    expect(store.currentGeneration).toBe(1);

    const next = store.add(record());
    expect(next.id).toBe(4);
    store.flush();
    expect(events.map((e) => e.type)).toEqual(["added", "removed", "removed", "added"]);
    store.dispose();
  });
});
