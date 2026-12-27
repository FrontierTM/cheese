import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import { createLowlight } from "lowlight";
import { cheeseQueryHighlightLanguage } from "./queryLanguage";

const lowlight = createLowlight({
  javascript,
  json,
  "cheese-query": cheeseQueryHighlightLanguage,
});

export type SyntaxLanguage = "javascript" | "json" | "query";

const LOWLIGHT_LANGUAGE: Record<SyntaxLanguage, string> = {
  javascript: "javascript",
  json: "json",
  query: "cheese-query",
};

export type HighlightNode =
  | { type: "text"; value: string }
  | { type: "element"; className: string; children: HighlightNode[] };

interface HastLikeNode {
  type?: string;
  value?: unknown;
  properties?: { className?: unknown };
  children?: unknown[];
}

function mapHastNode(node: unknown): HighlightNode | null {
  if (!node || typeof node !== "object") return null;
  const raw = node as HastLikeNode;
  if (raw.type === "text") return { type: "text", value: String(raw.value ?? "") };
  if (raw.type !== "element") return null;
  const classNameRaw = raw.properties?.className;
  const className = Array.isArray(classNameRaw)
    ? classNameRaw.join(" ")
    : typeof classNameRaw === "string"
      ? classNameRaw
      : "";
  const children = Array.isArray(raw.children)
    ? raw.children.map(mapHastNode).filter((child): child is HighlightNode => child !== null)
    : [];
  return { type: "element", className, children };
}

/**
 * Highlight source with lowlight (highlight.js AST) and return a small
 * React-friendly tree. Code text is kept as plain text nodes, so rendering
 * the tree cannot inject markup.
 */
export function highlightNodes(source: string, language: SyntaxLanguage): HighlightNode[] {
  const tree = lowlight.highlight(LOWLIGHT_LANGUAGE[language], source);
  return (tree.children as unknown[])
    .map(mapHastNode)
    .filter((node): node is HighlightNode => node !== null);
}

/** True when the whole string parses as JSON (used to highlight JSON console lines). */
export function isJsonDocument(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}
