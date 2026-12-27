import { describe, expect, test } from "bun:test";
import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildHighlightSegments,
  renderEntryKey,
  renderHighlighted,
  renderScalarValue,
} from "@/renderer/components/ui/viewers/json/JsonTreeRender";
import type { LeafMatchRef } from "@/renderer/lib/json/jsonTree";

function ref(start: number, end: number, index = 0): LeafMatchRef {
  return { start, end, index };
}

function markup(node: ReactNode): string {
  return renderToStaticMarkup(createElement(Fragment, null, node));
}

describe("json tree render helpers", () => {
  test("builds clamped, sorted, non-overlapping segments", () => {
    expect(buildHighlightSegments("abc", undefined, null)).toEqual([
      { text: "abc", matched: false, active: false, matchIndex: null },
    ]);
    expect(buildHighlightSegments("", [ref(1, 2)], null)).toEqual([
      { text: "", matched: false, active: false, matchIndex: null },
    ]);
    expect(
      buildHighlightSegments("abcdef", [ref(5, 9, 2), ref(-2, 2, 1), ref(1, 4, 3)], 2),
    ).toEqual([
      { text: "ab", matched: true, active: false, matchIndex: 1 },
      { text: "cd", matched: true, active: false, matchIndex: 3 },
      { text: "e", matched: false, active: false, matchIndex: null },
      { text: "f", matched: true, active: true, matchIndex: 2 },
    ]);
    expect(buildHighlightSegments("abc", [ref(Number.NaN, 2), ref(2, 1)], null)).toEqual([
      { text: "abc", matched: false, active: false, matchIndex: null },
    ]);
  });

  test("renders highlighted plain text with active match markup", () => {
    const output = markup(renderHighlighted('a"bcd', [ref(1, 4, 0), ref(4, 6, 1)], 1, true));
    expect(output).toContain("jt-match");
    expect(output).toContain("jt-match-current");
    expect(output).toContain('data-json-match-index="1"');
    expect(output).toContain("a");
  });

  test("renders scalar values with type classes and escaped strings", () => {
    expect(markup(renderScalarValue("hi", undefined, null))).toBe(
      '<span class="jt-string">&quot;hi&quot;</span>',
    );
    expect(markup(renderScalarValue(12, undefined, null))).toBe(
      '<span class="jt-number">12</span>',
    );
    expect(markup(renderScalarValue(true, undefined, null))).toBe(
      '<span class="jt-boolean">true</span>',
    );
    expect(markup(renderScalarValue(null, undefined, null))).toBe(
      '<span class="jt-null">null</span>',
    );
  });

  test("renders quoted object keys and bare array indices", () => {
    expect(markup(renderEntryKey("object", "key", undefined, null))).toBe(
      '<span class="jt-key">&quot;key&quot;</span>',
    );
    expect(markup(renderEntryKey("array", 3, undefined, null))).toBe(
      '<span class="jt-key">3</span>',
    );
    expect(markup(renderEntryKey("root", null, undefined, null))).toBe(
      '<span class="jt-key">&quot;&quot;</span>',
    );
  });
});
