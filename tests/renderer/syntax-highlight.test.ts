import { describe, expect, test } from "bun:test";
import {
  type HighlightNode,
  highlightNodes,
  isJsonDocument,
  type SyntaxLanguage,
} from "@/renderer/lib/syntax";

function flatten(nodes: readonly HighlightNode[]): Array<{ text: string; className: string }> {
  const result: Array<{ text: string; className: string }> = [];
  const visit = (list: readonly HighlightNode[], parentClass: string) => {
    for (const node of list) {
      if (node.type === "text") result.push({ text: node.value, className: parentClass });
      else visit(node.children, [parentClass, node.className].filter(Boolean).join(" "));
    }
  };
  visit(nodes, "");
  return result;
}

function spans(source: string, language: SyntaxLanguage) {
  return flatten(highlightNodes(source, language)).filter((entry) => entry.className);
}

describe("syntax highlighting helpers", () => {
  test("highlights JavaScript keywords, strings, numbers, functions, and comments", () => {
    const tokens = spans(
      'const answer = 42n;\nfunction greet(name) { console.log("hi", name); return true; }\n// note',
      "javascript",
    );
    expect(tokens).toContainEqual({ text: "const", className: "hljs-keyword" });
    expect(tokens).toContainEqual({ text: "42n", className: "hljs-number" });
    expect(tokens).toContainEqual({ text: "greet", className: "hljs-title function_" });
    expect(tokens).toContainEqual({ text: '"hi"', className: "hljs-string" });
    expect(tokens).toContainEqual({ text: "// note", className: "hljs-comment" });
  });

  test("highlights JSON keys, values, and punctuation", () => {
    const tokens = spans('{"name": "Cheese", "count": 3, "ok": true, "nil": null}', "json");
    expect(tokens).toContainEqual({ text: '"name"', className: "hljs-attr" });
    expect(tokens).toContainEqual({ text: '"Cheese"', className: "hljs-string" });
    expect(tokens).toContainEqual({ text: "3", className: "hljs-number" });
    expect(tokens.some((entry) => entry.className.includes("hljs-literal"))).toBe(true);
    expect(tokens.some((entry) => entry.className === "hljs-punctuation")).toBe(true);
  });

  test("highlights Cheese query qualifiers, operators, regexes, and values", () => {
    const tokens = spans(
      'packet:/^entity_/c OR size:>16kb -packet:keep_alive strings:"Welcome to"',
      "query",
    );
    expect(tokens).toContainEqual({ text: "packet:", className: "hljs-attr" });
    expect(tokens).toContainEqual({ text: "OR", className: "hljs-keyword" });
    expect(tokens.some((entry) => entry.className === "hljs-regexp")).toBe(true);
    expect(tokens.some((entry) => entry.className === "hljs-number")).toBe(true);
    expect(tokens.some((entry) => entry.className === "hljs-string")).toBe(true);
    expect(tokens.some((entry) => entry.className === "hljs-operator")).toBe(true);
  });

  test("keeps HTML-like code as plain text nodes", () => {
    const nodes = highlightNodes('const tag = "<img src=x onerror=1>";', "javascript");
    const text = flatten(nodes)
      .map((entry) => entry.text)
      .join("");
    expect(text).toBe('const tag = "<img src=x onerror=1>";');
    expect(flatten(nodes).some((entry) => entry.text.includes("<img src=x onerror=1>"))).toBe(true);
  });

  test("detects complete JSON documents for console highlighting", () => {
    expect(isJsonDocument('{"senderName":"Alex","message":"hi"}')).toBe(true);
    expect(isJsonDocument("  [1, 2, 3]  ")).toBe(true);
    expect(isJsonDocument("{not json}")).toBe(false);
    expect(isJsonDocument("plain text")).toBe(false);
    expect(isJsonDocument('"just a string"')).toBe(false);
    expect(isJsonDocument("")).toBe(false);
  });
});
