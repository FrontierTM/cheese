import { describe, expect, test } from "bun:test";
import { MAX_CODEC_DEPTH } from "@shared/codecs";
import { createDraftCase, createDraftField } from "@/renderer/features/codecs/builder/codecDraft";
import {
  appendCase,
  availableTypeOptions,
  buildSwitchOnOptions,
  changeFieldType,
  moveItem,
  nextFieldName,
  removeCaseAt,
  replaceCaseAt,
  setSwitchDefault,
} from "@/renderer/features/codecs/builder/codecFieldOptions";

describe("codec field options", () => {
  test("filters switch/named and composite depth availability", () => {
    const namedRoot = availableTypeOptions(true, 1).map((option) => option.value);
    expect(namedRoot).toContain("switch");
    expect(namedRoot).toContain("struct");

    const unnamed = availableTypeOptions(false, 1).map((option) => option.value);
    expect(unnamed).not.toContain("switch");

    const deep = availableTypeOptions(true, MAX_CODEC_DEPTH).map((option) => option.value);
    expect(deep).not.toContain("struct");
    expect(deep).toContain("u8");
  });

  test("picks the next unused field name case-insensitively", () => {
    const fields = [
      createDraftField("u8", "field4"),
      createDraftField("u8", "FIELD5"),
      createDraftField("u8", "other"),
    ];
    expect(nextFieldName(fields)).toBe("field6");
    expect(nextFieldName([])).toBe("field1");
  });

  test("moves list items in bounds without mutating the input", () => {
    const source = ["a", "b", "c"];
    expect(moveItem(source, 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(source, 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(source, 1, 1)).toEqual(["a", "b", "c"]);
    expect(moveItem(source, -1, 1)).toEqual(["a", "b", "c"]);
    expect(moveItem(source, 0, 9)).toEqual(["a", "b", "c"]);
    expect(source).toEqual(["a", "b", "c"]);
  });

  test("initializes defaults when switching field types", () => {
    const base = createDraftField("u8", "value");
    expect(changeFieldType(base, "u8", [])).toBeNull();

    const bytes = changeFieldType(base, "bytes", []);
    expect(bytes?.count).toBe("1");

    const array = changeFieldType(base, "array", []);
    expect(array?.count).toBe("varint");
    expect(array?.of?.type).toBe("u8");

    const optional = changeFieldType(base, "optional", []);
    expect(optional?.of?.type).toBe("u8");

    const struct = changeFieldType(base, "struct", []);
    expect(struct?.fields).toHaveLength(1);

    const switchField = changeFieldType(base, "switch", ["parent"]);
    expect(switchField?.cases).toHaveLength(1);
    expect(switchField?.on).toBe("parent");
  });

  test("builds switch options and replaces cases immutably", () => {
    expect(buildSwitchOnOptions(["a", "b"], "a")).toEqual([
      { value: "a", label: "a" },
      { value: "b", label: "b" },
    ]);
    expect(buildSwitchOnOptions(["a"], "missing")).toEqual([
      { value: "a", label: "a" },
      {
        value: "missing",
        label: "missing (missing)",
        description: "Not an earlier sibling field",
        disabled: true,
      },
    ]);

    const field = {
      ...createDraftField("switch", "s"),
      cases: [createDraftCase("0"), createDraftCase("1")],
    };
    const replacement = createDraftCase("2");
    const next = replaceCaseAt(field, 1, replacement);
    expect(next.cases[1]).toBe(replacement);
    expect(field.cases[1]?.key).toBe("1");

    const removed = removeCaseAt(field, 0);
    expect(removed.cases).toHaveLength(1);
    expect(removed.cases[0]?.key).toBe("1");
    expect(field.cases).toHaveLength(2);

    const appended = appendCase(field);
    expect(appended.cases).toHaveLength(3);
    expect(appended.cases[2]?.key).toBe("2");
    expect(field.cases).toHaveLength(2);
  });

  test("toggles the switch default schema without discarding an existing default", () => {
    const base = createDraftField("switch", "s");
    base.cases = [createDraftCase("0")];
    const enabled = setSwitchDefault(base, true);
    expect(enabled.hasDefault).toBe(true);
    expect(enabled.defaultField?.type).toBe("u8");
    expect(base.hasDefault).toBe(false);

    const customDefault = { ...enabled, defaultField: createDraftField("string", "def") };
    const disabled = setSwitchDefault(customDefault, false);
    expect(disabled.hasDefault).toBe(false);
    expect(disabled.defaultField?.name).toBe("def");
    expect(setSwitchDefault(customDefault, true).defaultField).toBe(customDefault.defaultField);
  });
});
