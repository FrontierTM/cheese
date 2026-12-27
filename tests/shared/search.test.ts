import { describe, expect, test } from "bun:test";
import type { PacketSummary } from "@shared/contracts/models";
import {
  compileSearchRegex,
  evaluateSummaryQuery,
  hasBlockingDiagnostics,
  literalMatcher,
  parseHexBytes,
  parseSearchQuery,
  parseSizeRanges,
  primaryDiagnostic,
  type QueryLeaf,
  type QueryNode,
  removeQueryRange,
  testExactMatcher,
  testStringMatcher,
  walkQueryLeaves,
} from "@shared/search";

function packet(overrides: Partial<PacketSummary> = {}): PacketSummary {
  return {
    id: 7,
    sessionId: 1,
    direction: "incoming",
    state: "play",
    version: "1.20.4",
    packetId: 0x27,
    name: "map_chunk",
    provenance: { kind: "relayed" },
    length: 2048,
    timestamp: 1000,
    ...overrides,
  };
}

function leaves(node: QueryNode | null): QueryLeaf[] {
  const found: QueryLeaf[] = [];
  walkQueryLeaves(node, (leaf) => found.push(leaf));
  return found;
}

function matches(query: string, summary: PacketSummary = packet()): boolean {
  const parsed = parseSearchQuery(query);
  expect(hasBlockingDiagnostics(parsed)).toBe(false);
  return evaluateSummaryQuery(parsed, summary);
}

function errorMessage(query: string): string | undefined {
  return primaryDiagnostic(parseSearchQuery(query))?.message;
}

describe("query parser basics", () => {
  test("empty and whitespace-only queries are inactive", () => {
    for (const raw of ["", "   "]) {
      const parsed = parseSearchQuery(raw);
      expect(parsed.ast).toBeNull();
      expect(parsed.active).toBe(false);
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.textScopes).toEqual(["meta"]);
      expect(parsed.requiresContent).toBe(false);
      expect(evaluateSummaryQuery(parsed, packet())).toBe(true);
    }
  });

  test("plain terms match metadata case-insensitively", () => {
    const summary = packet();
    expect(matches("map_chunk", summary)).toBe(true);
    expect(matches("MAP", summary)).toBe(true);
    expect(matches("0x27", summary)).toBe(true);
    expect(matches("0x2a", summary)).toBe(false);
    expect(matches("39", summary)).toBe(true);
    expect(matches("play", summary)).toBe(true);
    expect(matches("incoming", summary)).toBe(true);
    expect(matches("outgoing", summary)).toBe(false);
    expect(matches("1.20.4", summary)).toBe(true);
    expect(matches("session 1", summary)).toBe(true);
    expect(matches("2 KB", summary)).toBe(true);
    expect(matches("2 KB 1.20.4", summary)).toBe(true);
    expect(matches("2 KB 1.19", summary)).toBe(false);
  });

  test("packet qualifier: exact, quoted, globs, regex, comma lists", () => {
    const summary = packet();
    expect(matches("packet:map_chunk", summary)).toBe(true);
    expect(matches("name:map_chunk", summary)).toBe(true);
    expect(matches("packet:map_chunk2", summary)).toBe(false);
    expect(matches("packet:map_*", summary)).toBe(true);
    expect(matches("packet:*chunk*", summary)).toBe(true);
    expect(matches("packet:map_chun?", summary)).toBe(true);
    expect(matches("packet:map_chun", summary)).toBe(false);
    expect(matches("packet:/^map_/", summary)).toBe(true);
    expect(matches("packet:/^MAP/", summary)).toBe(true);
    expect(matches("packet:/^MAP/c", summary)).toBe(false);
    expect(matches("packet:map_chunk,keep_alive", summary)).toBe(true);
    expect(matches("packet:keep_alive,map_chunk", summary)).toBe(true);
    expect(matches("packet:keep_alive,update_time", summary)).toBe(false);
    expect(matches('packet:"map_chunk"', summary)).toBe(true);
    // Quoting disables wildcards.
    expect(matches('packet:"map_*"', summary)).toBe(false);
    expect(matches('packet:"map chunk"', packet({ name: "map chunk" }))).toBe(true);
  });

  test("id qualifier: hex, decimal, bare hex letters, lists, ranges", () => {
    const summary = packet({ packetId: 0x1a });
    expect(matches("id:0x1A", summary)).toBe(true);
    expect(matches("id:0x1a", summary)).toBe(true);
    expect(matches("id:26", summary)).toBe(true);
    expect(matches("id:1a", summary)).toBe(true);
    expect(matches("id:25", summary)).toBe(false);
    expect(matches("id:0x00,0x1a", summary)).toBe(true);
    expect(matches("id:0x10..0x20", summary)).toBe(true);
    expect(matches("id:0x1b..0x20", summary)).toBe(false);
    expect(matches("id:0x1b..*", summary)).toBe(false);
    expect(errorMessage("id:0xZZ")).toBe(
      "Expected a packet id like 0x1A or 39, or a range like 0x00..0x10.",
    );
    expect(hasBlockingDiagnostics(parseSearchQuery("id:/1a/"))).toBe(true);
  });

  test("dir, state, session, version qualifiers", () => {
    const incoming = packet();
    const outgoing = packet({ direction: "outgoing", state: "configuration", sessionId: 4 });
    expect(matches("dir:in", incoming)).toBe(true);
    expect(matches("dir:incoming", incoming)).toBe(true);
    expect(matches("direction:s2c", incoming)).toBe(true);
    expect(matches("dir:out", incoming)).toBe(false);
    expect(matches("dir:outgoing", outgoing)).toBe(true);
    expect(matches("dir:in,out", outgoing)).toBe(true);
    expect(errorMessage("dir:sideways")).toBe(
      "Unknown direction “sideways”. Use in (incoming) or out (outgoing).",
    );

    expect(matches("state:play", incoming)).toBe(true);
    expect(matches("state:config", outgoing)).toBe(true);
    expect(matches("phase:configuration", outgoing)).toBe(true);
    expect(matches("state:play,configuration", outgoing)).toBe(true);
    expect(matches("state:login", incoming)).toBe(false);
    expect(errorMessage("state:bogus")).toBe(
      "Unknown state “bogus”. Use handshake, status, login, configuration, or play.",
    );

    expect(matches("session:4", outgoing)).toBe(true);
    expect(matches("session:1", incoming)).toBe(true);
    expect(matches("session:1", packet({ sessionId: 10 }))).toBe(false);
    expect(matches("session:1..3", packet({ sessionId: 2 }))).toBe(true);
    expect(matches("session:2,4", outgoing)).toBe(true);
    expect(matches("session:4..*", outgoing)).toBe(true);
    expect(errorMessage("session:abc")).toBe("Expected a session number (3) or range (1..4).");

    expect(matches("version:1.20.4", incoming)).toBe(true);
    expect(matches("version:1.20.*", incoming)).toBe(true);
    expect(matches("version:/^1\\.20/", incoming)).toBe(true);
    expect(matches("version:1.20.1,1.20.4", incoming)).toBe(true);
    expect(matches("version:1.21", incoming)).toBe(false);
  });

  test("origin qualifier: relayed, generated, rewritten, and proxy shorthand", () => {
    const relayed = packet();
    const generated = packet({
      name: "login_start",
      provenance: { kind: "proxy_generated", reason: "login_start" },
    });
    const rewritten = packet({
      name: "success",
      provenance: { kind: "proxy_rewritten", reason: "spoofed_uuid" },
    });

    expect(matches("origin:relayed", relayed)).toBe(true);
    expect(matches("origin:relayed", generated)).toBe(false);
    expect(matches("origin:direct", relayed)).toBe(true);
    expect(matches("origin:generated", generated)).toBe(true);
    expect(matches("origin:proxy_generated", generated)).toBe(true);
    expect(matches("origin:rewritten", rewritten)).toBe(true);
    expect(matches("origin:proxy_rewritten", rewritten)).toBe(true);
    expect(matches("origin:proxy", generated)).toBe(true);
    expect(matches("origin:proxy", rewritten)).toBe(true);
    expect(matches("origin:proxy", relayed)).toBe(false);
    expect(matches("origin:generated,rewritten", generated)).toBe(true);
    expect(matches("origin:generated,rewritten", relayed)).toBe(false);
    expect(matches("-origin:proxy", relayed)).toBe(true);
    expect(matches("-origin:proxy", generated)).toBe(false);
    expect(matches("provenance:relayed", relayed)).toBe(true);

    expect(matches("spoofed", rewritten)).toBe(true);
    expect(matches('"spoofed uuid"', rewritten)).toBe(true);
    expect(matches("proxy_generated", generated)).toBe(true);
    expect(matches("generated", relayed)).toBe(false);
    expect(errorMessage("origin:magic")).toContain("Unknown origin “magic”");
    expect(errorMessage("origin:/proxy/")).toBe(
      "origin: expects relayed, generated, rewritten, or proxy.",
    );
  });

  test("size qualifier supports comparisons, ranges, units, and lists", () => {
    const summary = packet({ length: 2048 });
    expect(matches("size:2048", summary)).toBe(true);
    expect(matches("size:2kb", summary)).toBe(true);
    expect(matches("size:2KB", summary)).toBe(true);
    expect(matches("size:2k", summary)).toBe(true);
    expect(matches("size:1.5kb..3kb", summary)).toBe(true);
    expect(matches("size:>1kb", summary)).toBe(true);
    expect(matches("size:>2kb", summary)).toBe(false);
    expect(matches("size:>=2kb", summary)).toBe(true);
    expect(matches("size:<3kb", summary)).toBe(true);
    expect(matches("size:<2kb", summary)).toBe(false);
    expect(matches("size:<=2kb", summary)).toBe(true);
    expect(matches("size:64..512", summary)).toBe(false);
    expect(matches("size:64..512,2kb..4kb", summary)).toBe(true);
    expect(matches("size:1024..*", summary)).toBe(true);
    expect(errorMessage("size:large")).toBe(
      "Expected a size like >1kb, <64b, 64..512, or 1kb..4mb.",
    );
    expect(errorMessage("size:10..5")).toBe("Size range start must be smaller than its end.");
    expect(parseSizeRanges("1mb")).toEqual({
      ok: true,
      ranges: [{ min: 1_048_576, max: 1_048_576 }],
    });
    expect(parseSizeRanges(">1b")).toEqual({
      ok: true,
      ranges: [{ min: 2, max: Number.MAX_SAFE_INTEGER }],
    });
  });

  test("boolean operators, quotes, negation, and precedence", () => {
    const summary = packet(); // incoming play map_chunk
    expect(matches("packet:map_chunk OR packet:keep_alive", summary)).toBe(true);
    expect(matches("packet:keep_alive OR packet:update_time", summary)).toBe(false);
    expect(matches("packet:keep_alive OR packet:map_chunk packet:map_chunk", summary)).toBe(true);
    // OR has lower precedence than AND: a OR (b AND c).
    expect(matches("packet:keep_alive OR packet:map_chunk dir:out", summary)).toBe(false);
    expect(matches("packet:keep_alive OR packet:map_chunk dir:in", summary)).toBe(true);
    expect(matches("(packet:keep_alive OR packet:map_chunk) dir:out", summary)).toBe(false);
    expect(matches("packet:map_chunk AND dir:in", summary)).toBe(true);
    expect(matches("NOT dir:out", summary)).toBe(true);
    expect(matches("NOT dir:in", summary)).toBe(false);
    expect(matches("NOT (dir:in OR state:play)", summary)).toBe(false);
    expect(matches("dir:in -packet:keep_alive", summary)).toBe(true);
    expect(matches("-packet:map_chunk", summary)).toBe(false);
    expect(matches("-packet:map_chunk", packet({ name: "keep_alive" }))).toBe(true);
    expect(matches('"map_chunk"', summary)).toBe(true);
    expect(matches('"map chunk"', packet({ name: "map chunk" }))).toBe(true);
    expect(matches('"map chunk"', summary)).toBe(false);
    expect(matches("/^map_/", summary)).toBe(true);
    expect(matches("/^MAP_/c", summary)).toBe(false);
  });

  test("operator precedence produces the expected AST shape", () => {
    const parsed = parseSearchQuery("a OR b c");
    expect(parsed.ast?.kind).toBe("or");
    if (parsed.ast?.kind === "or") {
      expect(parsed.ast.children[0]?.kind).toBe("leaf");
      expect(parsed.ast.children[1]?.kind).toBe("and");
    }
    const grouped = parseSearchQuery("a (b OR c)");
    expect(grouped.ast?.kind).toBe("and");
    const negated = parseSearchQuery("NOT a b");
    expect(negated.ast?.kind).toBe("and");
    if (negated.ast?.kind === "and") {
      expect(negated.ast.children[0]?.kind).toBe("not");
    }
  });

  test("lowercase operators are literal text with a hint", () => {
    const parsed = parseSearchQuery("map_chunk or keep_alive");
    expect(hasBlockingDiagnostics(parsed)).toBe(false);
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.kind === "hint")).toBe(true);
    expect(leaves(parsed.ast)).toHaveLength(3);
    expect(evaluateSummaryQuery(parsed, packet())).toBe(false);
  });
});

describe("content scopes and qualifiers", () => {
  test("plain text defaults to metadata and requires no content search", () => {
    const parsed = parseSearchQuery("map_chunk dir:in");
    expect(parsed.requiresContent).toBe(false);
    expect(parsed.textScopes).toEqual(["meta"]);
    expect(parsed.preferredViews).toEqual([]);
    expect(parsed.hasContentLeaves).toBe(false);
  });

  test("in: scopes plain terms and requires content only for content scopes", () => {
    const strings = parseSearchQuery('in:strings "Welcome"');
    expect(strings.requiresContent).toBe(true);
    expect(strings.textScopes).toEqual(["strings"]);
    expect(strings.preferredViews).toEqual(["strings"]);

    const combined = parseSearchQuery("in:strings,json Welcome");
    expect(combined.requiresContent).toBe(true);
    expect(combined.textScopes).toEqual(["strings", "json"]);
    expect(combined.preferredViews).toEqual(["strings", "json"]);

    const meta = parseSearchQuery("in:meta Welcome");
    expect(meta.requiresContent).toBe(false);
    expect(meta.textScopes).toEqual(["meta"]);

    const all = parseSearchQuery("in:all Welcome");
    expect(all.requiresContent).toBe(true);
    expect(all.textScopes).toEqual(["meta", "strings", "json", "hex"]);
    expect(all.preferredViews).toEqual(["strings", "json", "hex"]);

    const noText = parseSearchQuery("in:strings dir:in");
    expect(noText.requiresContent).toBe(false);
    expect(noText.preferredViews).toEqual(["strings"]);

    expect(errorMessage("in:everywhere")).toBe(
      "Unknown search scope “everywhere”. Use strings, json, hex, meta, or all.",
    );
    expect(errorMessage("-in:hex")).toContain("in: cannot be negated");
  });

  test("view qualifiers are self-contained content leaves", () => {
    const strings = parseSearchQuery('strings:"Welcome to" packet:chat');
    expect(strings.requiresContent).toBe(true);
    expect(strings.preferredViews).toEqual(["strings"]);
    expect(strings.textScopes).toEqual(["meta"]);
    const stringLeaf = leaves(strings.ast).find((leaf) => leaf.kind === "strings");
    expect(stringLeaf?.kind).toBe("strings");
    if (stringLeaf?.kind === "strings") {
      expect(stringLeaf.matcher).toMatchObject({ type: "literal", value: "Welcome to" });
    }

    const json = parseSearchQuery("json:/health|food/");
    expect(json.requiresContent).toBe(true);
    expect(json.preferredViews).toEqual(["json"]);
    const jsonLeaf = leaves(json.ast)[0];
    expect(jsonLeaf?.kind).toBe("json");
    if (jsonLeaf?.kind === "json") expect(jsonLeaf.matcher.type).toBe("regex");

    const mixed = parseSearchQuery("json:a OR strings:b OR hex:00");
    expect(mixed.preferredViews).toEqual(["json", "strings", "hex"]);
  });

  test("hex qualifier: byte patterns, wildcards, quoted text, regex", () => {
    const pattern = parseSearchQuery("hex:1a 02 ?? ff");
    expect(hasBlockingDiagnostics(pattern)).toBe(false);
    expect(pattern.requiresContent).toBe(true);
    expect(pattern.preferredViews).toEqual(["hex"]);
    const leaf = leaves(pattern.ast)[0];
    expect(leaf?.kind).toBe("hex");
    if (leaf?.kind === "hex" && leaf.pattern.type === "bytes") {
      expect(leaf.pattern.bytes).toEqual([
        { value: 0x1a, mask: 0xff },
        { value: 0x02, mask: 0xff },
        { value: 0x00, mask: 0x00 },
        { value: 0xff, mask: 0xff },
      ]);
    }

    const contiguous = parseSearchQuery("hex:0x1a02ff");
    const contiguousLeaf = leaves(contiguous.ast)[0];
    if (contiguousLeaf?.kind === "hex" && contiguousLeaf.pattern.type === "bytes") {
      expect(contiguousLeaf.pattern.bytes).toEqual([
        { value: 0x1a, mask: 0xff },
        { value: 0x02, mask: 0xff },
        { value: 0xff, mask: 0xff },
      ]);
    }

    const nibbles = parseSearchQuery("hex:a? ?f 1a02");
    const nibbleLeaf = leaves(nibbles.ast)[0];
    if (nibbleLeaf?.kind === "hex" && nibbleLeaf.pattern.type === "bytes") {
      expect(nibbleLeaf.pattern.bytes).toEqual([
        { value: 0xa0, mask: 0xf0 },
        { value: 0x0f, mask: 0x0f },
        { value: 0x1a, mask: 0xff },
        { value: 0x02, mask: 0xff },
      ]);
    }

    const text = parseSearchQuery('hex:"Welcome to"');
    const textLeaf = leaves(text.ast)[0];
    expect(
      textLeaf?.kind === "hex" && textLeaf.pattern.type === "text" && textLeaf.pattern.text,
    ).toBe("Welcome to");

    const regex = parseSearchQuery("hex:/1a.{2}ff/i");
    const regexLeaf = leaves(regex.ast)[0];
    expect(regexLeaf?.kind === "hex" && regexLeaf.pattern.type).toBe("regex");

    // Hex tokens stop at operators and qualifiers.
    const combined = parseSearchQuery("hex:1a 02 OR packet:map_chunk");
    expect(combined.ast?.kind).toBe("or");
    expect(leaves(combined.ast)).toHaveLength(2);
    expect(leaves(combined.ast)[0]?.kind).toBe("hex");
    expect(leaves(combined.ast)[1]?.kind).toBe("packet");

    expect(hasBlockingDiagnostics(parseSearchQuery("hex:1a 0 OR packet:x"))).toBe(true);
    expect(errorMessage("hex:1")).toContain("two digits per byte");
    expect(errorMessage("hex:hello")).toContain("hex: expects bytes");
    expect(parseHexBytes("").ok).toBe(false);
    expect(errorMessage("hex:?")).toContain("two digits per byte");
  });

  test("string matcher helpers", () => {
    expect(testStringMatcher(literalMatcher("Chunk"), "MAP_CHUNK_DATA")).toBe(true);
    expect(testExactMatcher(literalMatcher("map_chunk"), "Map_Chunk")).toBe(true);
    expect(testExactMatcher(literalMatcher("map"), "map_chunk")).toBe(false);
  });
});

describe("diagnostics and recovery", () => {
  test("incomplete qualifier values do not block other terms", () => {
    const parsed = parseSearchQuery("packet:map_chunk packet:");
    expect(hasBlockingDiagnostics(parsed)).toBe(false);
    expect(primaryDiagnostic(parsed)?.kind).toBe("incomplete");
    expect(primaryDiagnostic(parsed)?.message).toBe("Add a value after packet:.");
    expect(leaves(parsed.ast)).toHaveLength(1);
    expect(evaluateSummaryQuery(parsed, packet())).toBe(true);

    const trailingAnd = parseSearchQuery("packet:map_chunk AND");
    expect(hasBlockingDiagnostics(trailingAnd)).toBe(false);
    expect(primaryDiagnostic(trailingAnd)?.kind).toBe("incomplete");
    expect(leaves(trailingAnd.ast)).toHaveLength(1);
    expect(evaluateSummaryQuery(trailingAnd, packet())).toBe(true);
  });

  test("unknown qualifiers suggest the closest key", () => {
    expect(errorMessage("pakcet:map_chunk")).toBe(
      "Unknown filter “pakcet:”. Did you mean “packet:”?",
    );
    expect(errorMessage("nonsense:x")).toBe(
      "Unknown filter “nonsense:”. Try packet:, id:, dir:, state:, session:, version:, size:, in:, strings:, json:, or hex:.",
    );
  });

  test("unterminated strings, regexes, and unbalanced parentheses", () => {
    expect(primaryDiagnostic(parseSearchQuery('"unterminated'))?.kind).toBe("incomplete");
    expect(primaryDiagnostic(parseSearchQuery("/unterminated"))?.message).toContain(
      "Unterminated regular expression",
    );
    expect(primaryDiagnostic(parseSearchQuery("(packet:a"))?.message).toBe(
      "Missing closing parenthesis.",
    );
    expect(primaryDiagnostic(parseSearchQuery("packet:a)"))?.message).toBe(
      "Unexpected closing parenthesis.",
    );
    expect(errorMessage("()")).toBe("Empty parentheses.");
    expect(errorMessage('""')).toBe("Quoted text cannot be empty.");
    expect(errorMessage("packet:")).toBe("Add a value after packet:.");
  });

  test("regex validation and safety guards", () => {
    expect(compileSearchRegex("abc").ok).toBe(true);
    const flagged = compileSearchRegex("abc", "ims");
    expect(flagged.ok).toBe(true);
    if (flagged.ok) expect(flagged.flags).toBe("ims");
    expect(compileSearchRegex("abc", "z").ok).toBe(false);
    expect(compileSearchRegex("", "").ok).toBe(false);
    expect(compileSearchRegex("(a+)+", "").ok).toBe(false);
    expect(compileSearchRegex("(a|aa)*b", "").ok).toBe(false);
    expect(compileSearchRegex("((a+))+", "").ok).toBe(false);
    expect(compileSearchRegex("((a)+)+", "").ok).toBe(false);
    expect(compileSearchRegex("(a?){25}a{25}", "").ok).toBe(false);
    expect(compileSearchRegex("(a{1,5})+", "").ok).toBe(false);
    expect(compileSearchRegex("(?:foo)+", "").ok).toBe(true);
    expect(compileSearchRegex("(a|b)", "").ok).toBe(true);
    expect(compileSearchRegex("(a+)(b+)", "").ok).toBe(true);
    expect(compileSearchRegex("[+*]+", "").ok).toBe(true);
    expect(errorMessage("packet:/(a+)+/")).toContain("too complex");
    expect(errorMessage("packet:/x/z")).toContain("Unsupported regex flag");
    expect(errorMessage("packet:/[/")).toContain("Invalid regex");
  });

  test("query length cap", () => {
    const parsed = parseSearchQuery(`a ${"b".repeat(2500)}`);
    expect(hasBlockingDiagnostics(parsed)).toBe(true);
    expect(primaryDiagnostic(parsed)?.message).toContain("Query is too long");
  });
});

describe("chips, highlights, and removal cleanup", () => {
  test("collects chips and highlights with ranges", () => {
    const raw = 'dir:in packet:map_* "hello world" -json:health';
    const parsed = parseSearchQuery(raw);
    expect(hasBlockingDiagnostics(parsed)).toBe(false);
    expect(parsed.chips.map((chip) => chip.label)).toEqual([
      "dir:in",
      "packet:map_*",
      '"hello world"',
      "json:health",
    ]);
    expect(parsed.chips.every((chip) => raw.slice(chip.start, chip.end) === chip.label)).toBe(true);
    expect(parsed.chips.map((chip) => chip.filter)).toEqual([true, true, false, true]);
    expect(
      parsed.highlights.some(
        (highlight) =>
          highlight.kind === "filter" && raw.slice(highlight.start, highlight.end) === "packet",
      ),
    ).toBe(true);
    expect(parsed.highlights.some((highlight) => highlight.kind === "negation")).toBe(true);
    expect(
      parsed.highlights.some(
        (highlight) =>
          highlight.kind === "string" &&
          raw.slice(highlight.start, highlight.end) === '"hello world"',
      ),
    ).toBe(true);
  });

  test("hex chip range covers all consumed byte tokens", () => {
    const raw = "dir:in hex:1a 02 ?? ff packet:map_chunk";
    const parsed = parseSearchQuery(raw);
    expect(hasBlockingDiagnostics(parsed)).toBe(false);
    expect(parsed.chips.map((chip) => chip.label)).toEqual([
      "dir:in",
      "hex:1a 02 ?? ff",
      "packet:map_chunk",
    ]);
  });

  test("removeQueryRange removes tokens and repairs dangling syntax", () => {
    const remove = (raw: string, index = 0) => {
      const chip = parseSearchQuery(raw).chips[index];
      if (!chip) throw new Error(`no chip ${index} in ${raw}`);
      return removeQueryRange(raw, chip.start, chip.end);
    };
    expect(remove("foo")).toBe("");
    expect(remove("foo bar")).toBe("bar");
    expect(remove("foo OR bar")).toBe("bar");
    expect(remove("foo OR bar", 1)).toBe("foo");
    expect(remove("foo AND bar")).toBe("bar");
    expect(remove("-foo")).toBe("");
    expect(remove("-foo bar")).toBe("bar");
    expect(remove("NOT (foo)")).toBe("");
    expect(remove("(foo OR bar)")).toBe("(bar)");
    expect(remove("(foo OR bar)", 1)).toBe("(foo)");
    expect(remove("a OR b OR c", 1)).toBe("a OR c");
    expect(remove("dir:in packet:map_chunk OR strings:hello", 1)).toBe("dir:in OR strings:hello");
    expect(remove("foo(packet:x)bar", 1)).toBe("foo bar");
    expect(remove('"x (OR y" AND packet:a', 1)).toBe('"x (OR y"');
  });

  test("quoted qualifier highlights cover escaped literal ranges", () => {
    const raw = 'strings:"a\\nb"';
    const parsed = parseSearchQuery(raw);
    const highlight = parsed.highlights.find((entry) => entry.kind === "string");
    expect(highlight).toBeDefined();
    if (highlight) expect(raw.slice(highlight.start, highlight.end)).toBe('"a\\nb"');
  });
});
