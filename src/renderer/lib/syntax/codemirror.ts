import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { cheeseQueryStreamLanguage } from "./queryLanguage";

/** Syntax colors aligned with the JSON tree viewer palette. */
const cheeseHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: "#ff8f73" },
  { tag: [tags.string, tags.special(tags.string)], color: "#8fe3b0" },
  { tag: tags.regexp, color: "#e0a6ff" },
  { tag: [tags.number, tags.integer, tags.float], color: "#ffa347" },
  { tag: [tags.bool, tags.null, tags.atom], color: "#ff8a6a" },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "#6f7782",
    fontStyle: "italic",
  },
  { tag: [tags.propertyName, tags.attributeName], color: "#ffb454" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: "#7dd3fc",
  },
  { tag: [tags.standard(tags.variableName), tags.className, tags.typeName], color: "#c9b6ff" },
  { tag: [tags.definition(tags.variableName)], color: "#f3eee4" },
  { tag: [tags.operator], color: "#e0a06a" },
  { tag: [tags.punctuation, tags.bracket, tags.separator], color: "#9d988f" },
  { tag: tags.invalid, color: "#ff7166" },
]);

const editorTheme = EditorView.theme(
  {
    "&": {
      color: "var(--color-cream)",
      backgroundColor: "transparent",
      fontSize: "12px",
    },
    ".cm-scroller": {
      fontFamily: "var(--font-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      lineHeight: "1.625",
      overflow: "auto",
    },
    ".cm-content": {
      caretColor: "var(--color-cream)",
      padding: "10px 12px",
      minHeight: "100%",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      border: "none",
      color: "var(--color-cream-faint)",
      fontFamily: "var(--font-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 8px 0 10px",
      minWidth: "30px",
      opacity: "0.55",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.025)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--color-cream-dim)",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
      backgroundColor: "rgba(255, 138, 31, 0.28) !important",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--color-cream)",
    },
    ".cm-placeholder": {
      color: "var(--color-cream-faint)",
    },
    ".cm-tooltip": {
      backgroundColor: "var(--color-surface-3)",
      border: "1px solid var(--color-line-strong)",
      color: "var(--color-cream)",
    },
  },
  { dark: true },
);

/** Shared CodeMirror theme + highlight style for every Cheese code editor. */
export const cheeseCodeMirrorTheme: Extension = [
  editorTheme,
  syntaxHighlighting(cheeseHighlightStyle),
];

const LANGUAGE_EXTENSIONS: Record<"javascript" | "json" | "query", Extension> = {
  javascript: javascript(),
  json: json(),
  query: cheeseQueryStreamLanguage,
};

export function codeMirrorLanguageExtension(language: "javascript" | "json" | "query"): Extension {
  return LANGUAGE_EXTENSIONS[language];
}
