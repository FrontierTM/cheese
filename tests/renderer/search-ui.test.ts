import { describe, expect, test } from "bun:test";
import { FILTER_COLORS, type FilterRule, type FilterRuleInput } from "@shared/contracts/models";
import { FILTERS_EXPORT_FORMAT, validateFilterQuery } from "@shared/filters/filters";
import { hasBlockingDiagnostics, parseSearchQuery } from "@shared/search";
import {
  buildFiltersExport,
  FILTER_COLOR_META,
  FILTER_COLOR_ORDER,
  FILTER_TEMPLATES,
  parseFiltersImport,
  QUERY_SNIPPETS,
} from "@/renderer/lib/filters/filtersUi";
import {
  applySuggestion,
  BUILDER_FIELDS,
  builderFieldMeta,
  builderRowsToQuery,
  buildSearchHighlightSpans,
  buildSearchSuggestions,
  createBuilderRow,
  type FilterBuilderRow,
  queryToBuilderRows,
} from "@/renderer/lib/search/searchUi";

describe("search syntax highlights", () => {
  test("spans cover the whole query and flag errors", () => {
    const raw = 'packet:map_* dir:in OR -strings:"hi there" size:>bad';
    const parsed = parseSearchQuery(raw);
    const spans = buildSearchHighlightSpans(raw, parsed);
    expect(spans.map((span) => raw.slice(span.start, span.end)).join("")).toBe(raw);
    // Spans are contiguous.
    let cursor = 0;
    for (const span of spans) {
      expect(span.start).toBe(cursor);
      cursor = span.end;
    }
    const kinds = new Set(spans.map((span) => span.kind));
    expect(kinds.has("filter")).toBe(true);
    expect(kinds.has("value")).toBe(true);
    expect(kinds.has("operator")).toBe(true);
    expect(kinds.has("negation")).toBe(true);
    expect(kinds.has("string")).toBe(true);
    expect(kinds.has("error")).toBe(true);
    expect(buildSearchHighlightSpans("", parseSearchQuery(""))).toEqual([]);
  });

  test("plain queries produce a single plain span", () => {
    const raw = "map_chunk";
    const spans = buildSearchHighlightSpans(raw, parseSearchQuery(raw));
    expect(spans).toEqual([{ start: 0, end: 9, kind: "text" }]);
  });
});

describe("search suggestions", () => {
  const base = {
    packetNames: ["map_chunk", "keep_alive", "chunk_batch_start", "chat_message"],
    packetIds: ["0x00", "0x27"],
    states: ["login", "play"],
    sessions: [1, 3, 12],
    versions: ["1.20.4", "1.21.4"],
    recents: ["dir:in size:>1kb", "packet:chat_message"],
  };

  test("empty query suggests recents then qualifiers", () => {
    const suggestions = buildSearchSuggestions({ ...base, raw: "", caret: 0 });
    expect(suggestions[0]).toMatchObject({
      section: "recents",
      label: "dir:in size:>1kb",
      insertText: "dir:in size:>1kb ",
      replaceStart: 0,
      replaceEnd: 0,
    });
    expect(suggestions[1]?.label).toBe("packet:chat_message");
    expect(suggestions[2]).toMatchObject({ section: "filters", label: "packet:" });
    expect(
      suggestions.every(
        (suggestion) => suggestion.insertText.endsWith(" ") || suggestion.label.endsWith(":"),
      ),
    ).toBe(true);
    expect(suggestions.length).toBeLessThanOrEqual(9);

    const allFilters = buildSearchSuggestions({
      ...base,
      raw: "",
      caret: 0,
      recents: [],
      limit: 20,
    });
    expect(allFilters.map((suggestion) => suggestion.label)).toContain("hex:");
    expect(allFilters.map((suggestion) => suggestion.label)).toContain("packet:");
  });

  test("qualifier keys complete with prefix and negation", () => {
    const result = buildSearchSuggestions({ ...base, raw: "dir:in pa", caret: 9 });
    expect(result).toEqual([
      {
        id: "filter-packet",
        section: "filters",
        label: "packet:",
        description: expect.stringContaining("Packet name"),
        replaceStart: 7,
        replaceEnd: 9,
        insertText: "packet:",
      },
    ]);

    const negated = buildSearchSuggestions({ ...base, raw: "-siz", caret: 4 });
    expect(negated[0]).toMatchObject({
      label: "-size:",
      insertText: "-size:",
      replaceStart: 0,
      replaceEnd: 4,
    });
    expect(buildSearchSuggestions({ ...base, raw: "zzz", caret: 3 })).toEqual([]);
  });

  test("qualifier values come from the current capture", () => {
    const packets = buildSearchSuggestions({ ...base, raw: "packet:ch", caret: 9 });
    // "chunk_batch_start" and "chat_message" contain "ch"; "map_chunk" also contains it.
    expect(packets.map((suggestion) => suggestion.label)).toEqual([
      "chunk_batch_start",
      "chat_message",
      "map_chunk",
    ]);
    expect(packets[0]).toMatchObject({
      section: "values",
      replaceStart: 7,
      replaceEnd: 9,
      insertText: "chunk_batch_start ",
    });

    const ids = buildSearchSuggestions({ ...base, raw: "id:0x", caret: 5 });
    expect(ids.map((suggestion) => suggestion.label)).toEqual(["0x00", "0x27"]);

    const dirs = buildSearchSuggestions({ ...base, raw: "dir:", caret: 4 });
    expect(dirs.map((suggestion) => suggestion.label)).toEqual(["in", "out"]);

    const sessions = buildSearchSuggestions({ ...base, raw: "session:1", caret: 9 });
    expect(sessions.map((suggestion) => suggestion.label)).toEqual(["1", "12"]);

    const versions = buildSearchSuggestions({ ...base, raw: "version:1.2", caret: 11 });
    expect(versions.map((suggestion) => suggestion.label)).toEqual(["1.20.4", "1.21.4"]);

    const scopes = buildSearchSuggestions({ ...base, raw: "in:strings,js", caret: 13 });
    expect(scopes).toHaveLength(1);
    expect(scopes[0]).toMatchObject({
      label: "json",
      replaceStart: 11,
      replaceEnd: 13,
      insertText: "json ",
    });
    const applied = applySuggestion("in:strings,js", scopes[0]!);
    expect(applied).toEqual({ value: "in:strings,json ", caret: 16 });

    const sizes = buildSearchSuggestions({ ...base, raw: "size:", caret: 5 });
    expect(sizes.map((suggestion) => suggestion.label)).toContain(">16kb");

    const states = buildSearchSuggestions({ ...base, raw: "state:st", caret: 8 });
    expect(states.map((suggestion) => suggestion.label)).toEqual(["status"]);

    const origins = buildSearchSuggestions({ ...base, raw: "origin:re", caret: 9 });
    expect(origins.map((suggestion) => suggestion.label)).toEqual(["relayed", "rewritten"]);
  });

  test("quoted, regex, and unknown qualifier contexts suggest nothing", () => {
    expect(buildSearchSuggestions({ ...base, raw: 'packet:"map', caret: 11 })).toEqual([]);
    expect(buildSearchSuggestions({ ...base, raw: "strings:/we", caret: 11 })).toEqual([]);
    expect(buildSearchSuggestions({ ...base, raw: "nope:value", caret: 10 })).toEqual([]);
  });

  test("applySuggestion replaces the active token range", () => {
    expect(
      applySuggestion("dir:in pa", {
        replaceStart: 7,
        replaceEnd: 9,
        insertText: "packet:",
      }),
    ).toEqual({ value: "dir:in packet:", caret: 14 });
  });
});

describe("visual filter builder", () => {
  test("field metadata covers every field with valid default modes", () => {
    for (const meta of BUILDER_FIELDS) {
      expect(meta.modes.length).toBeGreaterThan(0);
      const row = createBuilderRow(meta.value);
      expect(row.field).toBe(meta.value);
      expect(row.mode).toBe(meta.modes[0]?.value ?? "value");
      expect(builderFieldMeta(meta.value).label).toBe(meta.label);
    }
  });

  function row(
    patch: Partial<FilterBuilderRow> & { field: FilterBuilderRow["field"] },
  ): FilterBuilderRow {
    const base = createBuilderRow(patch.field);
    return { ...base, mode: base.mode, ...patch };
  }

  test("builds queries from rows", () => {
    expect(builderRowsToQuery([], "all")).toBe("");
    expect(builderRowsToQuery([row({ field: "text", value: "  " })], "all")).toBe("");
    expect(builderRowsToQuery([row({ field: "text", value: "map_chunk" })], "all")).toBe(
      "map_chunk",
    );
    expect(builderRowsToQuery([row({ field: "text", value: "hello world" })], "all")).toBe(
      '"hello world"',
    );
    expect(
      builderRowsToQuery(
        [
          row({ field: "packet", value: "map_*" }),
          row({ field: "packet", value: "keep_alive", negate: true }),
          row({ field: "packet", value: "a/b", mode: "regex", negate: true }),
          row({ field: "dir", value: "in" }),
          row({ field: "state", value: "play" }),
          row({ field: "origin", value: "proxy" }),
          row({ field: "id", value: "0x27" }),
          row({ field: "session", value: "1..4" }),
          row({ field: "version", value: "1.20.*" }),
        ],
        "all",
      ),
    ).toBe(
      "packet:map_* AND -packet:keep_alive AND -packet:/a\\/b/ AND dir:in AND state:play AND origin:proxy AND id:0x27 AND session:1..4 AND version:1.20.*",
    );
    expect(
      builderRowsToQuery(
        [
          row({ field: "size", value: "1kb", mode: ">" }),
          row({ field: "size", value: "64", value2: "512", mode: "range" }),
          row({ field: "size", value: "2mb", mode: "exact" }),
        ],
        "any",
      ),
    ).toBe("size:>1kb OR size:64..512 OR size:2mb");
    expect(
      builderRowsToQuery(
        [
          row({ field: "strings", value: "Welcome to" }),
          row({ field: "json", value: "^mine", mode: "regex" }),
          row({ field: "hex", value: "1a 02 ?? ff", mode: "bytes" }),
          row({ field: "hex", value: 'say "hi"', mode: "text" }),
          row({ field: "hex", value: "\\x1a.{2}", mode: "regex" }),
        ],
        "all",
      ),
    ).toBe(
      'strings:"Welcome to" AND json:/^mine/ AND hex:1a 02 ?? ff AND hex:"say \\"hi\\"" AND hex:/\\x1a.{2}/',
    );
  });

  test("round-trips builder-compatible flat queries", () => {
    const rows: FilterBuilderRow[] = [
      row({ field: "packet", value: "map_*" }),
      row({ field: "text", value: "hello world", negate: true }),
      row({ field: "strings", value: "Welcome to" }),
      row({ field: "json", value: "health", negate: true }),
      row({ field: "dir", value: "out" }),
      row({ field: "origin", value: "rewritten" }),
      row({ field: "size", value: "1kb", mode: ">" }),
      row({ field: "size", value: "1kb", value2: "4kb", mode: "range" }),
      row({ field: "hex", value: "1a 02 ?? ff", mode: "bytes" }),
      row({ field: "hex", value: "café", mode: "text" }),
      row({ field: "hex", value: "/abc/", mode: "regex" }),
    ];
    const query = builderRowsToQuery(rows, "all");
    const parsed = queryToBuilderRows(query);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.join).toBe("all");
    expect(
      parsed.rows.map((entry) => [
        entry.field,
        entry.mode,
        entry.value,
        entry.value2,
        entry.negate,
      ]),
    ).toEqual(
      rows.map((entry) => [entry.field, entry.mode, entry.value, entry.value2, entry.negate]),
    );
    expect(builderRowsToQuery(parsed.rows, parsed.join)).toBe(query);

    const anyQuery = builderRowsToQuery(
      [row({ field: "packet", value: "a" }), row({ field: "packet", value: "b" })],
      "any",
    );
    expect(anyQuery).toBe("packet:a OR packet:b");
    const anyParsed = queryToBuilderRows(anyQuery);
    expect(anyParsed?.join).toBe("any");
    expect(anyParsed?.rows).toHaveLength(2);

    const single = queryToBuilderRows("map_chunk");
    expect(single?.join).toBe("all");
    expect(single?.rows[0]).toMatchObject({ field: "text", mode: "contains", value: "map_chunk" });

    const regex = queryToBuilderRows("/^map/ -id:0x27");
    expect(regex?.rows[0]).toMatchObject({ field: "text", mode: "regex", value: "/^map/" });
    expect(regex?.rows[1]).toMatchObject({
      field: "id",
      mode: "value",
      value: "0x27",
      negate: true,
    });
    const quoted = queryToBuilderRows('"/^map/"');
    expect(quoted?.rows[0]).toMatchObject({ field: "text", mode: "contains", value: "/^map/" });

    const regexPlain = queryToBuilderRows("json:/foo/ strings:/bar/i");
    expect(regexPlain?.rows[0]).toMatchObject({ field: "json", mode: "regex", value: "/foo/" });
    expect(regexPlain?.rows[1]).toMatchObject({ field: "strings", mode: "regex", value: "/bar/i" });

    const flattened = queryToBuilderRows("(packet:a OR packet:b) OR packet:c");
    expect(flattened?.join).toBe("any");
    expect(flattened?.rows).toHaveLength(3);
  });

  test("builder refuses mixed nested logic, in: scopes, and invalid queries", () => {
    expect(queryToBuilderRows("(packet:a OR packet:b) dir:in")).toBeNull();
    expect(queryToBuilderRows("NOT (packet:a OR packet:b)")).toBeNull();
    expect(queryToBuilderRows("in:strings Welcome")).toBeNull();
    expect(queryToBuilderRows("in:meta dir:in")).toBeNull();
    expect(queryToBuilderRows("packet:")).toBeNull();
    expect(queryToBuilderRows("pakcet:x")).toBeNull();
    expect(queryToBuilderRows("")).toBeNull();
    expect(queryToBuilderRows("packet:a OR packet:b dir:in")).toBeNull();
  });

  test("built queries always parse cleanly for representative rows", () => {
    const rows: FilterBuilderRow[] = BUILDER_FIELDS.map((meta) => {
      const base = createBuilderRow(meta.value);
      if (meta.value === "dir") return { ...base, value: "in" };
      if (meta.value === "state") return { ...base, value: "play" };
      if (meta.value === "origin") return { ...base, value: "proxy" };
      if (meta.value === "size") return { ...base, value: "1kb", mode: ">" };
      if (meta.value === "hex") return { ...base, value: "1a 02 ?? ff", mode: "bytes" };
      if (meta.value === "id") return { ...base, value: "0x27" };
      if (meta.value === "session") return { ...base, value: "1..2" };
      if (meta.value === "version") return { ...base, value: "1.20.*" };
      return { ...base, value: "sample" };
    });
    const query = builderRowsToQuery(rows, "all");
    expect(hasBlockingDiagnostics(parseSearchQuery(query))).toBe(false);
    expect(validateFilterQuery(query)).toBeUndefined();

    const regexRow = row({ field: "strings", value: "/welcome/i", mode: "regex" });
    expect(hasBlockingDiagnostics(parseSearchQuery(builderRowsToQuery([regexRow], "all")))).toBe(
      false,
    );
  });
});

describe("filter colors, templates, snippets, and import/export", () => {
  test("every filter color has metadata in a stable order", () => {
    expect(FILTER_COLOR_ORDER).toEqual([...FILTER_COLORS]);
    for (const color of FILTER_COLORS) {
      const meta = FILTER_COLOR_META[color];
      expect(meta.value).toBe(color);
      expect(meta.dot.length).toBeGreaterThan(0);
      expect(meta.wash.length).toBeGreaterThan(0);
    }
  });

  test("starter templates use valid metadata-only queries", () => {
    expect(FILTER_TEMPLATES.length).toBeGreaterThanOrEqual(6);
    const names = new Set<string>();
    for (const template of FILTER_TEMPLATES) {
      expect(names.has(template.name)).toBe(false);
      names.add(template.name);
      expect(FILTER_COLORS).toContain(template.color);
      expect(validateFilterQuery(template.query)).toBeUndefined();
      const parsed = parseSearchQuery(template.query);
      expect(parsed.requiresContent).toBe(false);
      expect(parsed.diagnostics.some((diagnostic) => diagnostic.kind === "error")).toBe(false);
    }
  });

  test("query reference snippets parse without errors", () => {
    expect(QUERY_SNIPPETS.length).toBeGreaterThanOrEqual(12);
    for (const snippet of QUERY_SNIPPETS) {
      const parsed = parseSearchQuery(snippet.query);
      const blocking = parsed.diagnostics.filter((diagnostic) => diagnostic.kind === "error");
      expect({ query: snippet.query, blocking }).toEqual({ query: snippet.query, blocking: [] });
      expect(parsed.active).toBe(true);
      expect(parseSearchQuery(`${snippet.query} dir:in`).active).toBe(true);
    }
  });

  test("export and import round-trip rules", () => {
    const rules: FilterRule[] = FILTER_TEMPLATES.slice(0, 2).map((template, index) => ({
      id: `id-${index}`,
      name: template.name,
      description: template.description,
      query: template.query,
      color: template.color,
      enabled: index === 0,
      actions: { highlight: true, alert: index === 0 ? "toast" : "off", capture: "keep" },
      createdAt: 10 + index,
      updatedAt: 20 + index,
    }));
    const exported = buildFiltersExport(rules);
    const document = JSON.parse(exported) as Record<string, unknown>;
    expect(document.format).toBe(FILTERS_EXPORT_FORMAT);
    expect(Array.isArray(document.filters)).toBe(true);
    expect((document.filters as Array<Record<string, unknown>>)[0]).not.toHaveProperty("id");
    expect((document.filters as Array<Record<string, unknown>>)[0]).not.toHaveProperty("createdAt");

    const imported = parseFiltersImport(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.rules).toEqual(
        rules.map((rule) => ({
          name: rule.name,
          description: rule.description,
          query: rule.query,
          color: rule.color,
          enabled: rule.enabled,
          actions: rule.actions,
        })),
      );
    }

    const arrayImport = parseFiltersImport(JSON.stringify([rules[0]]));
    expect(arrayImport.ok).toBe(true);
  });

  test("import rejects malformed payloads with helpful messages", () => {
    const expectError = (text: string, message: string | RegExp) => {
      const result = parseFiltersImport(text);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        if (typeof message === "string") expect(result.message).toBe(message);
        else expect(result.message).toMatch(message);
      }
    };
    expectError("", "Paste exported filters JSON first.");
    expectError("{not json", "That is not valid JSON. Paste the output of Copy JSON.");
    expectError('{"filters": []}', "The import did not contain any filters.");
    expectError('{"filters": "nope"}', "No filters list was found in the JSON.");
    expectError(
      '{"format": "other@1", "filters": []}',
      "Unsupported filters format “other@1”. Expected cheese-filters@1.",
    );
    expectError("[]", "The import did not contain any filters.");

    const validInput: FilterRuleInput = {
      name: "Valid",
      description: "",
      query: "packet:x",
      color: "mint",
      enabled: true,
      actions: { highlight: true, alert: "off", capture: "keep" },
    };
    expectError(
      JSON.stringify({ filters: [validInput, { bad: true }] }),
      "Item 2 is not a valid filter.",
    );
    expect(parseFiltersImport(JSON.stringify([validInput, { nope: 1 }]))).toEqual({
      ok: false,
      message: "Item 2 is not a valid filter.",
    });
  });
});
