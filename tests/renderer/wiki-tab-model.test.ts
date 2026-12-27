import { describe, expect, test } from "bun:test";
import {
  hasWebviewElement,
  scrollToAnchorScript,
  wikiPageAnchor,
  wikiPageBase,
  wikiTargetCacheKey,
} from "@/renderer/features/monitor/wiki/wikiTabModel";

describe("wiki tab model", () => {
  test("builds stable cache keys", () => {
    expect(wikiTargetCacheKey("1.20.4", "play", "incoming", "keep_alive")).toBe(
      "1.20.4\u0000play\u0000incoming\u0000keep_alive",
    );
  });

  test("splits page base and anchor", () => {
    expect(wikiPageBase("https://wiki.example/Page#Section")).toBe("https://wiki.example/Page");
    expect(wikiPageAnchor("https://wiki.example/Page#Section")).toBe("Section");
    expect(wikiPageAnchor("https://wiki.example/Page")).toBeNull();
    expect(wikiPageBase("https://wiki.example/Page")).toBe("https://wiki.example/Page");
  });

  test("generates escaped scroll scripts for anchors and null", () => {
    const anchored = scrollToAnchorScript('He said "hi"');
    expect(anchored).toContain('const id = "He said \\"hi\\"";');
    expect(anchored).toContain('window.scrollTo({ top, behavior: "auto" });');
    const top = scrollToAnchorScript(null);
    expect(top).toContain("const id = null;");
    expect(top).toContain('return "top";');
  });

  test("detects webview availability without throwing", () => {
    expect(typeof hasWebviewElement()).toBe("boolean");
  });
});
