import { describe, expect, test } from "bun:test";
import {
  filterOptions,
  findInitialActive,
  findTypeaheadMatch,
  firstEnabledIndex,
  jumpActiveIndex,
  resolveMenuKeyAction,
  type SelectOption,
  stepActiveIndex,
} from "@/renderer/components/ui/forms/select/selectModel";

const OPTIONS: SelectOption[] = [
  { value: "a", label: "Alpha", group: "First", keywords: ["one"] },
  { value: "b", label: "Beta", description: "Second letter", disabled: true },
  { value: "c", label: "Gamma", meta: "third", group: "Second" },
  { value: "d", label: "Delta", group: "Second" },
];

describe("select model", () => {
  test("filters by label, description, meta, group and keywords", () => {
    expect(filterOptions(OPTIONS, "").map((option) => option.value)).toEqual(["a", "b", "c", "d"]);
    expect(filterOptions(OPTIONS, "second").map((option) => option.value)).toEqual(["b", "c", "d"]);
    expect(filterOptions(OPTIONS, "third").map((option) => option.value)).toEqual(["c"]);
    expect(filterOptions(OPTIONS, "one alpha").map((option) => option.value)).toEqual(["a"]);
    expect(filterOptions(OPTIONS, "missing")).toEqual([]);
  });

  test("initial active prefers the selected option and skips disabled neighbors", () => {
    expect(findInitialActive(OPTIONS, "c")).toBe(2);
    expect(findInitialActive(OPTIONS, "b")).toBe(2);
    expect(findInitialActive(OPTIONS, "missing")).toBe(0);
    expect(findInitialActive([OPTIONS[1]!], "b")).toBe(-1);
    expect(firstEnabledIndex(OPTIONS)).toBe(0);
  });

  test("typeahead wraps around and ignores disabled options", () => {
    expect(findTypeaheadMatch(OPTIONS, "g", 0)).toBe(2);
    expect(findTypeaheadMatch(OPTIONS, "al", 2)).toBe(0);
    expect(findTypeaheadMatch(OPTIONS, "b", 0)).toBe(-1);
    expect(findTypeaheadMatch(OPTIONS, "", 0)).toBe(-1);
  });

  test("stepping wraps over enabled options and supports page steps", () => {
    expect(stepActiveIndex(OPTIONS, 0, 1)).toBe(2);
    expect(stepActiveIndex(OPTIONS, 2, -1)).toBe(0);
    expect(stepActiveIndex(OPTIONS, 0, 1, 2)).toBe(3);
    expect(stepActiveIndex(OPTIONS, -1, -1)).toBe(3);
    expect(stepActiveIndex([OPTIONS[1]!], 0, 1)).toBe(0);
    expect(stepActiveIndex([], -1, 1)).toBe(-1);
  });

  test("jumping finds the first and last enabled options", () => {
    expect(jumpActiveIndex(OPTIONS, "first")).toBe(0);
    expect(jumpActiveIndex(OPTIONS, "last")).toBe(3);
    expect(jumpActiveIndex([OPTIONS[1]!], "first")).toBe(-1);
    expect(jumpActiveIndex([OPTIONS[1]!], "last")).toBe(-1);
  });

  test("maps menu keys to navigation actions", () => {
    expect(resolveMenuKeyAction("Tab", { isSearchable: false, shiftKey: true })).toEqual({
      kind: "tab",
      backwards: true,
    });
    expect(resolveMenuKeyAction("ArrowDown", { isSearchable: true })).toEqual({
      kind: "step",
      direction: 1,
      steps: 1,
    });
    expect(resolveMenuKeyAction("PageUp", { isSearchable: true })).toEqual({
      kind: "step",
      direction: -1,
      steps: 8,
    });
    expect(resolveMenuKeyAction("Home", { isSearchable: false })).toEqual({
      kind: "jump",
      to: "first",
    });
    expect(resolveMenuKeyAction("End", { isSearchable: true })).toBeNull();
    expect(resolveMenuKeyAction("Enter", { isSearchable: true })).toEqual({ kind: "select" });
    expect(resolveMenuKeyAction(" ", { isSearchable: false })).toEqual({ kind: "select" });
    expect(resolveMenuKeyAction(" ", { isSearchable: true })).toBeNull();
    expect(resolveMenuKeyAction("g", { isSearchable: false })).toEqual({ kind: "typeahead" });
    expect(resolveMenuKeyAction("g", { isSearchable: false, hasModifier: true })).toBeNull();
    expect(resolveMenuKeyAction("g", { isSearchable: true })).toBeNull();
    expect(resolveMenuKeyAction("Escape", { isSearchable: false })).toBeNull();
  });
});
