import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import { buildQueryEvalPlan, parseSearchQuery } from "@shared/search";
import {
  buildJsonSearchLeaves,
  buildStringsText,
  getPacketMatchDetails,
  packetMatchesPlan,
  type SearchablePacket,
  searchPacketList,
} from "@/main/capture/search/searchEngine";

function packet(overrides: Partial<SearchablePacket> = {}): SearchablePacket {
  return {
    id: 1,
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x0f,
    name: "chat_message",
    provenance: { kind: "relayed" },
    length: 0,
    timestamp: 1000,
    raw: Buffer.from("Welcome to the server\u0000tail", "latin1"),
    data: { message: "Welcome to the server" },
    ...overrides,
  };
}

function planFor(query: string) {
  const parsed = parseSearchQuery(query);
  expect(parsed.diagnostics.filter((diagnostic) => diagnostic.kind === "error")).toEqual([]);
  return buildQueryEvalPlan(parsed);
}

function details(packetToSearch: SearchablePacket, query: string, cap?: number) {
  return getPacketMatchDetails(packetToSearch, planFor(query), cap);
}

describe("strings content search", () => {
  test("maps payload bytes like the Strings view", () => {
    const raw = Buffer.from([0x41, 0x00, 0x7f, 0x20, 0x7e, 0xff, 0x0a, 0x42]);
    expect(buildStringsText(raw)).toBe("A.. ~..B");
  });

  test("literal matches are case-insensitive with byte offsets", () => {
    const raw = Buffer.from("xx welcome WELCOME welcome yy", "latin1");
    const target = packet({ raw, length: raw.length });
    const result = details(target, "strings:welcome");
    expect(result.counts.strings).toBe(3);
    expect(result.strings).toEqual([
      { start: 3, end: 10 },
      { start: 11, end: 18 },
      { start: 19, end: 26 },
    ]);
    expect(
      result.strings.map((range) => raw.subarray(range.start, range.end).toString("latin1")),
    ).toEqual(["welcome", "WELCOME", "welcome"]);
    expect(result.counts.json).toBe(0);
    expect(result.counts.hex).toBe(0);
  });

  test("non-printable bytes appear as dots and match the rendered text", () => {
    const raw = Buffer.from([0x61, 0x00, 0x62, 0x61, 0x62]);
    const target = packet({ raw, length: raw.length });
    const result = details(target, 'strings:"a.b"');
    expect(result.strings).toEqual([{ start: 0, end: 3 }]);
  });

  test("regex matches over the strings text and skips empty matches", () => {
    const raw = Buffer.from("id=42 hp=7 id=100", "latin1");
    const target = packet({ raw, length: raw.length });
    const result = details(target, "strings:/id=\\d+/");
    expect(result.counts.strings).toBe(2);
    expect(result.strings).toEqual([
      { start: 0, end: 5 },
      { start: 11, end: 17 },
    ]);
    expect(details(target, "strings:/x*/").counts.strings).toBe(0);
    expect(details(target, "strings:/ID=\\d+/c").counts.strings).toBe(0);
  });

  test("preview caps do not hide matches later in the payload", () => {
    const raw = Buffer.alloc(70_000, 0x2e);
    raw.write("needle", 66_000, "latin1");
    const target = packet({ raw, length: raw.length });
    const result = details(target, "strings:needle");
    expect(result.strings).toEqual([{ start: 66_000, end: 66_006 }]);
  });

  test("caps matches per view and flags truncation", () => {
    const raw = Buffer.from("aaaaaaaaaa", "latin1");
    const target = packet({ raw, length: raw.length });
    const result = details(target, "strings:a", 3);
    expect(result.counts.strings).toBe(3);
    expect(result.strings).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});

describe("hex content search", () => {
  const raw = Buffer.from([
    0x1a, 0x02, 0xaa, 0xff, 0x1a, 0x02, 0xbb, 0xff, 0x1a, 0x02, 0xcc, 0xff, 0x1e, 0x02, 0xdd, 0xff,
  ]);
  const target = packet({ raw, length: raw.length });

  test("byte patterns with ?? wildcard bytes and non-overlapping matches", () => {
    const result = details(target, "hex:1a 02 ?? ff");
    expect(result.counts.hex).toBe(3);
    expect(result.hex).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 8 },
      { start: 8, end: 12 },
    ]);
    expect(result.counts.strings).toBe(0);
    expect(result.counts.json).toBe(0);
  });

  test("contiguous hex, 0x prefix, and nibble wildcards", () => {
    expect(details(target, "hex:0x1a02??ff").hex).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 8 },
      { start: 8, end: 12 },
    ]);
    expect(details(target, "hex:1? 02 ?c ff").hex).toEqual([{ start: 8, end: 12 }]);
    expect(details(target, "hex:?e 02 ?? ?f").hex).toEqual([{ start: 12, end: 16 }]);
    expect(details(target, "hex:1a 02 ??").hex).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
  });

  test("quoted text matches ASCII/UTF-8 bytes case-insensitively", () => {
    const welcome = Buffer.from("xxWeLcOmEyy", "latin1");
    const result = details(packet({ raw: welcome, length: welcome.length }), 'hex:"welcome"');
    expect(result.hex).toEqual([{ start: 2, end: 9 }]);

    const accented = Buffer.from("caf\u00e9", "utf8"); // 63 61 66 c3 a9
    expect(
      details(packet({ raw: accented, length: accented.length }), 'hex:"caf\u00e9"').hex,
    ).toEqual([{ start: 0, end: 5 }]);
    expect(
      details(packet({ raw: accented, length: accented.length }), 'hex:"CAF\u00c9"').hex,
    ).toEqual([]);
  });

  test("regex over raw bytes uses byte offsets and \\xNN escapes", () => {
    const result = details(target, "hex:/\\x1a.{2}\\xff/c");
    expect(result.hex).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 8 },
      { start: 8, end: 12 },
    ]);
    // Default regex matching is case-insensitive; latin1 characters are single bytes.
    const upper = details(packet({ raw: Buffer.from("ABC", "latin1") }), "hex:/abc/");
    expect(upper.hex).toEqual([{ start: 0, end: 3 }]);
    expect(details(target, "hex:/\\x1e.{2}\\xff/").hex).toEqual([{ start: 12, end: 16 }]);
  });
});

describe("json content search", () => {
  const data = {
    health: 20,
    message: { text: "Welcome to the server", extra: [{ text: "Welcome back" }] },
    buffer: Buffer.from([0xde, 0xad]),
    big: 12345678901234567890n,
    hidden: undefined,
    list: ["alpha", "beta"],
  };
  const target = packet({ data, raw: Buffer.from("nothing here") });

  test("flattens sanitised keys and scalar values", () => {
    const leaves = buildJsonSearchLeaves(data);
    expect(leaves.map((leaf) => [leaf.path.join("."), leaf.part, leaf.text])).toEqual([
      ["health", "key", "health"],
      ["health", "value", "20"],
      ["message", "key", "message"],
      ["message.text", "key", "text"],
      ["message.text", "value", "Welcome to the server"],
      ["message.extra", "key", "extra"],
      ["message.extra.0.text", "key", "text"],
      ["message.extra.0.text", "value", "Welcome back"],
      ["buffer", "key", "buffer"],
      ["buffer", "value", "0xdead"],
      ["big", "key", "big"],
      ["big", "value", "12345678901234567890"],
      ["list", "key", "list"],
      ["list.0", "value", "alpha"],
      ["list.1", "value", "beta"],
    ]);
  });

  test("literal search matches keys and values with paths and offsets", () => {
    const result = details(target, "json:Welcome");
    expect(result.json).toEqual([
      { path: ["message", "text"], part: "value", start: 0, end: 7 },
      { path: ["message", "extra", 0, "text"], part: "value", start: 0, end: 7 },
    ]);
    expect(result.counts.json).toBe(2);

    const keys = details(target, "json:text");
    expect(keys.json.map((match) => [match.path.join("."), match.part, match.start])).toEqual([
      ["message.text", "key", 0],
      ["message.extra.0.text", "key", 0],
    ]);

    const buffer = details(target, "json:0xDEAD");
    expect(buffer.json).toEqual([{ path: ["buffer"], part: "value", start: 0, end: 6 }]);

    const number = details(target, "json:20");
    expect(number.json).toEqual([{ path: ["health"], part: "value", start: 0, end: 2 }]);

    const big = details(target, "json:789012");
    expect(big.json).toEqual([{ path: ["big"], part: "value", start: 6, end: 12 }]);
  });

  test("regex search and nested array values", () => {
    const result = details(target, "json:/^wel|^alpha$/");
    expect(result.json).toEqual([
      { path: ["message", "text"], part: "value", start: 0, end: 3 },
      { path: ["message", "extra", 0, "text"], part: "value", start: 0, end: 3 },
      { path: ["list", 0], part: "value", start: 0, end: 5 },
    ]);
    expect(details(target, "json:/^alpha$/").json).toEqual([
      { path: ["list", 0], part: "value", start: 0, end: 5 },
    ]);
    expect(details(target, "json:/BETA/").json).toEqual([
      { path: ["list", 1], part: "value", start: 0, end: 4 },
    ]);
  });

  test("root primitives and error fallbacks", () => {
    const root = packet({ data: "hello root", raw: Buffer.from("x") });
    expect(details(root, "json:root").json).toEqual([
      { path: [], part: "value", start: 6, end: 10 },
    ]);
    const toJSON = () => ({ ok: true });
    const weird = { toJSON };
    expect(Array.isArray(buildJsonSearchLeaves(weird))).toBe(true);
  });
});

describe("combined query evaluation", () => {
  const chat = packet({
    id: 1,
    name: "chat_message",
    raw: Buffer.from("[CHAT] Welcome to the server", "latin1"),
    data: { message: "Welcome to the server", sender: "Alex" },
  });
  const keepAlive = packet({
    id: 2,
    name: "keep_alive",
    packetId: 0x26,
    raw: Buffer.from([0x26, 0x00, 0x01]),
    data: { keepAliveId: 42n },
  });
  const quietChat = packet({
    id: 3,
    name: "chat_message",
    raw: Buffer.from("[CHAT] nothing interesting", "latin1"),
    data: { message: "nothing interesting" },
  });
  const packets = [chat, keepAlive, quietChat];

  test("searchPacketList reports views and counts for content matches", () => {
    const results = searchPacketList(packets, planFor("strings:Welcome"));
    expect(results).toEqual([
      { id: 1, views: ["strings"], counts: { strings: 1, json: 0, hex: 0 } },
    ]);

    const both = searchPacketList(packets, planFor('in:strings,json "Welcome"'));
    expect(both).toEqual([
      { id: 1, views: ["strings", "json"], counts: { strings: 1, json: 1, hex: 0 } },
    ]);

    const hexText = searchPacketList(packets, planFor("in:hex Welcome"));
    expect(hexText).toEqual([{ id: 1, views: ["hex"], counts: { strings: 0, json: 0, hex: 1 } }]);
  });

  test("metadata OR content still reports content hits for matching packets", () => {
    const results = searchPacketList(packets, planFor("packet:chat_message OR strings:Welcome"));
    expect(results.map((result) => result.id)).toEqual([1, 3]);
    expect(results[0]).toEqual({
      id: 1,
      views: ["strings"],
      counts: { strings: 1, json: 0, hex: 0 },
    });
    expect(results[1]).toEqual({
      id: 3,
      views: [],
      counts: { strings: 0, json: 0, hex: 0 },
    });
  });

  test("AND, OR, NOT, and content scopes combine correctly", () => {
    expect(
      searchPacketList(packets, planFor("strings:Welcome json:sender")).map((r) => r.id),
    ).toEqual([1]);
    expect(searchPacketList(packets, planFor("strings:Welcome json:sender dir:outgoing"))).toEqual(
      [],
    );
    expect(
      searchPacketList(packets, planFor("packet:keep_alive OR strings:Welcome")).map((r) => r.id),
    ).toEqual([1, 2]);
    expect(
      searchPacketList(packets, planFor("packet:chat_message -strings:Welcome")).map((r) => r.id),
    ).toEqual([3]);
    expect(searchPacketList(packets, planFor("hex:26 00 01")).map((r) => r.id)).toEqual([2]);
    expect(searchPacketList(packets, planFor("json:42")).map((r) => r.id)).toEqual([2]);
    expect(searchPacketList(packets, planFor('hex:"[CHAT]" json:Alex')).map((r) => r.id)).toEqual([
      1,
    ]);
  });

  test("metadata-only plans still work through the engine", () => {
    const plan = planFor("packet:keep_alive");
    expect(searchPacketList(packets, plan)).toEqual([
      { id: 2, views: [], counts: { strings: 0, json: 0, hex: 0 } },
    ]);
    expect(packetMatchesPlan(keepAlive, plan)).toBe(true);
    expect(packetMatchesPlan(chat, plan)).toBe(false);
    expect(getPacketMatchDetails(keepAlive, plan).counts).toEqual({ strings: 0, json: 0, hex: 0 });
  });

  test("getPacketMatchDetails summary matches list views", () => {
    const plan = planFor('in:strings,json "Welcome"');
    const detail = getPacketMatchDetails(chat, plan);
    expect(detail.counts).toEqual({ strings: 1, json: 1, hex: 0 });
    expect(detail.strings).toEqual([{ start: 7, end: 14 }]);
    expect(detail.json).toEqual([{ path: ["message"], part: "value", start: 0, end: 7 }]);
  });

  test("empty plan matches every packet with no hits", () => {
    const plan = planFor("   ");
    expect(searchPacketList(packets, plan).map((r) => r.id)).toEqual([1, 2, 3]);
    expect(getPacketMatchDetails(chat, plan).counts).toEqual({ strings: 0, json: 0, hex: 0 });
  });

  test("duplicate content terms do not duplicate match ranges", () => {
    const detail = details(chat, "strings:Welcome OR strings:Welcome");
    expect(detail.strings).toEqual([{ start: 7, end: 14 }]);
    expect(detail.counts.strings).toBe(1);
  });

  test("summary data with content summary type is assignable to PacketSummary", () => {
    const summary: PacketSummary = {
      id: chat.id,
      sessionId: chat.sessionId,
      direction: chat.direction,
      state: chat.state,
      version: chat.version,
      packetId: chat.packetId,
      name: chat.name,
      provenance: { kind: "relayed" },
      length: chat.length,
      timestamp: chat.timestamp,
    };
    expect(summary.name).toBe("chat_message");
  });
});
