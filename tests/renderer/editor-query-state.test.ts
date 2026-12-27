import { describe, expect, test } from "bun:test";
import { analyzeEditorQuery } from "@/renderer/features/filters/editor/editorQueryState";

describe("filter editor query analysis", () => {
  test("accepts non-empty valid queries with trimmed preview text", () => {
    const state = analyzeEditorQuery("  packet:keep_alive  ");
    expect(state.valid).toBe(true);
    expect(state.blocked).toBe(false);
    expect(state.trimmed).toBe("packet:keep_alive");
    expect(state.parsed.ast).not.toBeNull();
    expect(state.diagnostic).toBeUndefined();
  });

  test("blocks empty, incomplete, and invalid queries", () => {
    expect(analyzeEditorQuery("   ").valid).toBe(false);
    const incomplete = analyzeEditorQuery("packet:");
    expect(incomplete.valid).toBe(false);
    expect(incomplete.diagnostic).toBeDefined();
    const invalid = analyzeEditorQuery("(packet:keep_alive");
    expect(invalid.valid).toBe(false);
    expect(invalid.blocked).toBe(true);
    expect(invalid.diagnostic).toBeDefined();
  });
});
