import { describe, expect, test } from "bun:test";
import type { JsonMatch, JsonPathSegment } from "@shared/contracts/models";
import {
  buildMatchIndex,
  buildPathRevealState,
  buildRevealState,
  childPathKey,
  escapeJsonFragment,
  isContainerValue,
  isPathKeyDescendant,
  JSON_TREE_PAGE_SIZE,
  parseJsonText,
  parsePathKey,
  pickRevealTarget,
  TreeExpansionStore,
  TreeLinkStore,
} from "@/renderer/lib/json/jsonTree";

function match(
  path: JsonPathSegment[],
  part: JsonMatch["part"],
  start: number,
  end: number,
): JsonMatch {
  return { path, part, start, end };
}

describe("json tree parsing", () => {
  test("parses valid JSON values and describes malformed input", () => {
    expect(parseJsonText('{"a":[1,true,null]}')).toEqual({
      ok: true,
      value: { a: [1, true, null] },
    });
    expect(parseJsonText("")).toEqual({ ok: false, message: expect.any(String) });
    expect(parseJsonText("{broken")).toEqual({ ok: false, message: expect.any(String) });
  });

  test("recognizes container values", () => {
    expect(isContainerValue({})).toBe(true);
    expect(isContainerValue([])).toBe(true);
    expect(isContainerValue(null)).toBe(false);
    expect(isContainerValue(undefined)).toBe(false);
    expect(isContainerValue("text")).toBe(false);
    expect(isContainerValue(42)).toBe(false);
  });
});

describe("json tree match index and reveal state", () => {
  test("groups key and value matches by canonical path and keeps match indexes", () => {
    const matches: JsonMatch[] = [
      match(["a"], "key", 0, 1),
      match(["a"], "value", 0, 3),
      match(["a"], "value", 5, 7),
      match(["b"], "value", 0, 2),
    ];
    const index = buildMatchIndex(matches);
    expect(index.size).toBe(2);
    expect(index.get('["a"]')).toEqual({
      key: [{ index: 0, start: 0, end: 1 }],
      value: [
        { index: 1, start: 0, end: 3 },
        { index: 2, start: 5, end: 7 },
      ],
    });
    expect(index.get('["b"]')).toEqual({ value: [{ index: 3, start: 0, end: 2 }] });
    expect(buildMatchIndex(undefined).size).toBe(0);
    expect(buildMatchIndex([]).size).toBe(0);
  });

  test("picks the active match when valid and otherwise falls back to the first match", () => {
    const matches = [match(["a"], "value", 0, 1), match(["b"], "value", 0, 1)];
    expect(pickRevealTarget(matches, 1)).toBe(matches[1]);
    expect(pickRevealTarget(matches, null)).toBe(matches[0]);
    expect(pickRevealTarget(matches, -1)).toBe(matches[0]);
    expect(pickRevealTarget(matches, 2)).toBe(matches[0]);
    expect(pickRevealTarget([], 0)).toBeUndefined();
    expect(pickRevealTarget(undefined, 0)).toBeUndefined();
  });

  test("forces open ancestors and raises visible counts along nested paths", () => {
    const value = { a: { b: [10, 20, { c: 1 }] } };
    const reveal = buildPathRevealState(value, ["a", "b", 2, "c"]);
    expect([...reveal.forcedOpen]).toEqual(["[]", '["a"]', '["a","b"]', '["a","b",2]']);
    expect(Object.fromEntries(reveal.requiredCounts)).toEqual({
      "[]": 1,
      '["a"]': 1,
      '["a","b"]': 3,
      '["a","b",2]': 1,
    });

    expect(buildPathRevealState(value, []).forcedOpen.size).toBe(0);
    expect(buildRevealState(value, undefined).forcedOpen.size).toBe(0);
    expect(buildRevealState(value, match(["a", "b", 0], "value", 0, 1))).toEqual(
      buildPathRevealState(value, ["a", "b", 0]),
    );

    const missing = buildPathRevealState(value, ["a", "missing", "x"]);
    expect([...missing.forcedOpen]).toEqual(["[]"]);
    expect(Object.fromEntries(missing.requiredCounts)).toEqual({ "[]": 1 });

    const badIndex = buildPathRevealState(value, ["a", "b", "not-a-number"]);
    expect([...badIndex.forcedOpen]).toEqual(["[]", '["a"]']);
    expect(badIndex.requiredCounts.has('["a","b"]')).toBe(false);
  });
});

describe("json path keys", () => {
  test("builds and parse canonical child path keys", () => {
    expect(childPathKey("[]", "a")).toBe('["a"]');
    expect(childPathKey('["a"]', 2)).toBe('["a",2]');
    const specialKey = 'quote" newline\n';
    const key = childPathKey(childPathKey("[]", specialKey), 0);
    expect(parsePathKey(key)).toEqual([specialKey, 0]);
    expect(parsePathKey("not-json")).toEqual([]);
    expect(parsePathKey('{"a":1}')).toEqual([]);
    expect(parsePathKey('[1,"a",true,null,{"x":1}]')).toEqual([1, "a"]);
  });

  test("detects descendant path keys without matching sibling prefixes", () => {
    expect(isPathKeyDescendant('["a"]', "[]")).toBe(true);
    expect(isPathKeyDescendant("[]", "[]")).toBe(false);
    expect(isPathKeyDescendant('["a",0]', '["a"]')).toBe(true);
    expect(isPathKeyDescendant('["a","b"]', '["a"]')).toBe(true);
    expect(isPathKeyDescendant('["ab"]', '["a"]')).toBe(false);
    expect(isPathKeyDescendant('["a"]', '["a","b"]')).toBe(false);
  });

  test("escapes JSON string fragments without surrounding quotes", () => {
    expect(escapeJsonFragment("plain")).toBe("plain");
    expect(escapeJsonFragment('a"b')).toBe('a\\"b');
    expect(escapeJsonFragment("a\nb")).toBe("a\\nb");
    expect(escapeJsonFragment("a\\b")).toBe("a\\\\b");
    expect(escapeJsonFragment("\u0001")).toBe("\\u0001");
  });
});

describe("json tree expansion and link stores", () => {
  test("tracks default expansion, user toggles, pagination, and temporary direct reveal", () => {
    const store = new TreeExpansionStore();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    expect(store.isExpanded("root", true)).toBe(true);
    store.toggle("root", true);
    expect(store.isExpanded("root", true)).toBe(false);
    store.toggle("root", true);
    expect(store.isExpanded("root", true)).toBe(true);
    store.toggle("closed", false);
    expect(store.isExpanded("closed", false)).toBe(true);
    expect(notifications).toBe(3);

    expect(store.visibleLimit("list", 0)).toBe(JSON_TREE_PAGE_SIZE);
    expect(store.visibleLimit("list", 140)).toBe(140);
    store.showMore("list", JSON_TREE_PAGE_SIZE);
    expect(store.visibleLimit("list", 0)).toBe(JSON_TREE_PAGE_SIZE * 2);
    expect(notifications).toBe(4);

    const forced = new Set(['["a"]']);
    const required = new Map([['["a"]', 140]]);
    store.setDirectReveal(forced, required);
    expect(store.isExpanded('["a"]', false)).toBe(true);
    expect(store.visibleLimit('["a"]', 0)).toBe(140);
    expect(notifications).toBe(5);

    store.setDirectReveal(new Set(forced), new Map(required));
    expect(notifications).toBe(5);
    store.setDirectReveal(new Set(), new Map());
    expect(store.isExpanded('["a"]', false)).toBe(false);
    expect(store.visibleLimit('["a"]', 0)).toBe(JSON_TREE_PAGE_SIZE);
    expect(notifications).toBe(6);

    unsubscribe();
    store.toggle("after-unsubscribe", false);
    expect(notifications).toBe(6);
  });

  test("tracks linked field states and descendant rows", () => {
    const store = new TreeLinkStore();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    expect(store.rowState('["a"]')).toBe("none");
    store.setLink('["a"]', false);
    expect(store.rowState('["a"]')).toBe("linked");
    expect(store.rowState('["a",0]')).toBe("descendant");
    expect(store.rowState('["b"]')).toBe("none");
    expect(notifications).toBe(1);

    store.setLink('["a"]', false);
    expect(notifications).toBe(1);
    store.setLink('["a"]', true);
    expect(store.rowState('["a"]')).toBe("linked-pinned");
    expect(notifications).toBe(2);

    store.setLink(null, false);
    expect(store.rowState('["a"]')).toBe("none");
    expect(notifications).toBe(3);

    unsubscribe();
    store.setLink('["b"]', false);
    expect(notifications).toBe(3);
  });
});
