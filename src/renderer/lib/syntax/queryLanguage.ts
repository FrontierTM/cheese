import { StreamLanguage } from "@codemirror/language";
import { QUALIFIER_KEYS } from "@shared/search";
import type hljs from "highlight.js/lib/core";

const QUALIFIERS = new Set(QUALIFIER_KEYS.map((key) => key.toLowerCase()));
const LOGICAL_OPERATORS = new Set(["AND", "OR", "NOT"]);
const QUALIFIER_PATTERN = new RegExp(`\\b(?:${QUALIFIER_KEYS.join("|")}):`, "i");
const NUMBER_SOURCE =
  "(?:0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?[a-zA-Z]*(?:\\.\\.(?:\\d+(?:\\.\\d+)?[a-zA-Z]*|\\*))?|\\d*\\.\\d+[a-zA-Z]*)";
const NUMBER_PATTERN = new RegExp(NUMBER_SOURCE);
const STREAM_NUMBER_PATTERN = new RegExp(`^${NUMBER_SOURCE}`);
const REGEX_SOURCE = "\\/(?:\\\\.|[^/\\\\\\r\\n])+\\/[a-z]*";
const REGEX_PATTERN = new RegExp(REGEX_SOURCE, "i");
const STREAM_REGEX_PATTERN = new RegExp(`^${REGEX_SOURCE}`, "i");

/** highlight.js grammar for read-only Cheese packet search queries. */
export const cheeseQueryHighlightLanguage: Parameters<typeof hljs.registerLanguage>[1] = () => ({
  name: "Cheese Query",
  case_insensitive: true,
  contains: [
    { className: "keyword", begin: /\b(?:AND|OR|NOT)\b/ },
    { className: "attr", begin: QUALIFIER_PATTERN },
    { className: "regexp", begin: REGEX_PATTERN },
    { className: "string", begin: /"(?:\\.|[^"\\\r\n])*"?/ },
    { className: "number", begin: NUMBER_PATTERN, relevance: 0 },
    { className: "operator", begin: /[<>]=?|\.\.|[*?,-]/ },
    { className: "punctuation", begin: /[()]/ },
  ],
});

interface QueryStreamState {
  expectValue: boolean;
  termStart: boolean;
}

/**
 * CodeMirror stream parser for Cheese packet search queries. Uses the same
 * qualifier list as the search engine so editor highlighting tracks syntax.
 */
export const cheeseQueryStreamLanguage = StreamLanguage.define<QueryStreamState>({
  startState: () => ({ expectValue: false, termStart: true }),
  token(stream, state) {
    if (stream.eatSpace()) {
      state.expectValue = false;
      state.termStart = true;
      return null;
    }

    const char = stream.peek();
    if (char === "(" || char === ")") {
      stream.next();
      state.expectValue = false;
      state.termStart = char === "(";
      return "punctuation";
    }
    if (char === "-" && state.termStart) {
      stream.next();
      state.termStart = false;
      return "operator";
    }
    if (char === '"') {
      stream.next();
      let escaped = false;
      while (!stream.eol()) {
        const current = stream.next();
        if (escaped) escaped = false;
        else if (current === "\\") escaped = true;
        else if (current === '"') break;
      }
      state.expectValue = false;
      state.termStart = false;
      return "string";
    }
    if (char === "/" && (state.expectValue || state.termStart)) {
      if (stream.match(STREAM_REGEX_PATTERN)) {
        state.expectValue = false;
        state.termStart = false;
        return "regexp";
      }
    }
    if (char === ">" || char === "<" || char === "=") {
      stream.match(/^[<>]=?=?|^=/);
      state.expectValue = false;
      state.termStart = false;
      return "operator";
    }
    if (stream.match(STREAM_NUMBER_PATTERN)) {
      state.expectValue = false;
      state.termStart = false;
      return "number";
    }
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const word = stream.current();
      if (!state.expectValue && stream.peek() === ":" && QUALIFIERS.has(word.toLowerCase())) {
        stream.next();
        state.expectValue = true;
        state.termStart = false;
        return "attributeName";
      }
      if (state.termStart && LOGICAL_OPERATORS.has(word)) {
        state.termStart = true;
        return "keyword";
      }
      if (state.expectValue) {
        stream.match(/^[^\s()]*/);
        state.expectValue = false;
        state.termStart = false;
        return "string";
      }
      state.termStart = false;
      return null;
    }
    if (state.expectValue) {
      stream.match(/^[^\s()]+/);
      state.expectValue = false;
      state.termStart = false;
      return "string";
    }
    if (stream.match(/^[*?,]/)) {
      state.termStart = false;
      return "operator";
    }
    stream.next();
    state.termStart = false;
    return null;
  },
});
