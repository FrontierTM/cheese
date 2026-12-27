import type { ContentView } from "@shared/contracts/models";
import { walkQueryLeaves } from "./searchEvaluate";
import { literalMatcher, regexMatcher } from "./searchMatchers";
import { SearchQueryReader } from "./searchParserReader";
import {
  MAX_QUERY_LENGTH,
  type ParsedSearchQuery,
  type QueryNode,
  type TextScope,
} from "./searchTypes";

const LOWER_OPERAND_HINT = /^(and|or|not)$/;

class QueryParser extends SearchQueryReader {
  parse(): QueryNode | null {
    this.skipWs();
    if (this.pos >= this.length) return null;
    const node = this.parseOr();
    this.skipWs();
    if (this.pos < this.length) {
      const start = this.pos;
      if (this.raw[this.pos] === ")") {
        this.error("error", "Unexpected closing parenthesis.", start, start + 1);
        this.pos += 1;
      } else {
        this.error(
          "error",
          `Unexpected “${this.peekSnippet()}”.`,
          start,
          Math.min(this.length, start + 1),
        );
        this.pos += 1;
      }
    }
    return node;
  }

  private parseOr(): QueryNode | null {
    const first = this.parseAnd();
    const children: QueryNode[] = first ? [first] : [];

    if (!first) {
      this.skipWs();
      const leadingStart = this.pos;
      if (this.consumeKeyword("OR")) {
        this.diag("incomplete", "Add an expression before OR.", leadingStart, leadingStart + 2);
        const next = this.parseAnd();
        if (next) children.push(next);
      }
    }

    while (true) {
      this.skipWs();
      const opStart = this.pos;
      if (!this.consumeKeyword("OR")) break;
      const next = this.parseAnd();
      if (next) {
        children.push(next);
      } else {
        this.diag("incomplete", "Add an expression after OR.", opStart, opStart + 2);
        break;
      }
    }

    if (children.length === 0) return null;
    return children.length === 1 ? (children[0] ?? null) : { kind: "or", children };
  }

  private parseAnd(): QueryNode | null {
    const children: QueryNode[] = [];
    while (true) {
      this.skipWs();
      if (this.pos >= this.length) break;
      const ch = this.raw[this.pos];
      if (ch === ")") break;
      if (this.peekKeyword("OR")) break;
      const opStart = this.pos;
      if (this.consumeKeyword("AND")) {
        if (children.length === 0) {
          this.diag("incomplete", "Add an expression before AND.", opStart, opStart + 3);
        }
        this.skipWs();
        if (
          this.pos >= this.length ||
          this.raw[this.pos] === ")" ||
          this.peekKeyword("OR") ||
          this.peekKeyword("AND")
        ) {
          this.diag("incomplete", "Add an expression after AND.", opStart, opStart + 3);
        }
        continue;
      }
      const before = this.pos;
      const node = this.parseNot();
      if (node) children.push(node);
      if (this.pos === before) {
        this.error(
          "error",
          `Unexpected “${this.peekSnippet()}”.`,
          this.pos,
          Math.min(this.length, this.pos + 1),
        );
        this.pos += 1;
      }
    }
    if (children.length === 0) return null;
    return children.length === 1 ? (children[0] ?? null) : { kind: "and", children };
  }

  private parseNot(): QueryNode | null {
    this.skipWs();
    if (this.pos >= this.length) return null;
    const ch = this.raw[this.pos];
    if (ch === "-" && this.pos + 1 < this.length && !/\s/.test(this.raw[this.pos + 1] ?? "")) {
      const start = this.pos;
      this.pos += 1;
      this.highlight(start, start + 1, "negation");
      const child = this.parseNot();
      if (!child) {
        this.diag("incomplete", "Add an expression after -.", start, this.pos);
        return null;
      }
      return this.negate(child, start, this.pos);
    }
    if (this.peekKeyword("NOT")) {
      const start = this.pos;
      this.consumeKeyword("NOT");
      const child = this.parseNot();
      if (!child) {
        this.diag("incomplete", "Add an expression after NOT.", start, start + 3);
        return null;
      }
      return this.negate(child, start, this.pos);
    }
    return this.parsePrimary();
  }

  private negate(child: QueryNode, start: number, end: number): QueryNode | null {
    if (child.kind === "leaf" && child.leaf.kind === "in") {
      this.error("error", "in: cannot be negated; use NOT on the search text instead.", start, end);
      return null;
    }
    return { kind: "not", child };
  }

  private parsePrimary(): QueryNode | null {
    this.skipWs();
    if (this.pos >= this.length) return null;
    const ch = this.raw[this.pos];
    if (ch === "(") {
      const open = this.pos;
      this.pos += 1;
      this.highlight(open, open + 1, "paren");
      const inner = this.parseOr();
      this.skipWs();
      if (this.pos < this.length && this.raw[this.pos] === ")") {
        const close = this.pos;
        this.pos += 1;
        this.highlight(close, close + 1, "paren");
        if (!inner) {
          this.diag("incomplete", "Empty parentheses.", open, close + 1);
        }
      } else {
        this.diag("incomplete", "Missing closing parenthesis.", open, open + 1);
      }
      return inner;
    }
    if (ch === ")") return null;
    return this.parseTerm();
  }

  private parseTerm(): QueryNode | null {
    this.skipWs();
    if (this.pos >= this.length) return null;
    const start = this.pos;
    const ch = this.raw[this.pos];

    if (ch === '"') {
      const quoted = this.readQuoted();
      if (!quoted) return null;
      if (quoted.value.length === 0) {
        this.error("error", "Quoted text cannot be empty.", start, quoted.end);
        return null;
      }
      this.highlight(start, quoted.end, "string");
      this.chips.push({
        start,
        end: quoted.end,
        label: this.raw.slice(start, quoted.end),
        filter: false,
      });
      return { kind: "leaf", leaf: { kind: "text", matcher: literalMatcher(quoted.value) } };
    }

    if (ch === "/") {
      const compiled = this.readRegex();
      if (!compiled) return null;
      this.chips.push({
        start,
        end: compiled.end,
        label: this.raw.slice(start, compiled.end),
        filter: false,
      });
      return {
        kind: "leaf",
        leaf: {
          kind: "text",
          matcher: regexMatcher(compiled.regex, compiled.source, compiled.flags),
        },
      };
    }

    const word = this.readBareWord();
    if (!word) {
      this.error(
        "error",
        `Unexpected “${this.raw[this.pos] ?? ""}”.`,
        this.pos,
        Math.min(this.length, this.pos + 1),
      );
      this.pos += 1;
      return null;
    }

    if (this.pos < this.length && this.raw[this.pos] === ":") {
      const colon = this.pos;
      this.pos += 1;
      this.highlight(word.start, colon, "filter");
      return this.parseQualifier(word.value, word.start);
    }

    if (LOWER_OPERAND_HINT.test(word.value)) {
      this.diag(
        "hint",
        `Operators are uppercase: write ${word.value.toUpperCase()} instead of ${word.value}.`,
        word.start,
        word.end,
      );
    }
    this.highlight(word.start, word.end, "text");
    this.chips.push({ start: word.start, end: word.end, label: word.value, filter: false });
    return { kind: "leaf", leaf: { kind: "text", matcher: literalMatcher(word.value) } };
  }
}

function addPreferred(list: ContentView[], view: ContentView): void {
  if (!list.includes(view)) list.push(view);
}

/** Parse a Monitor search query. Never throws; diagnostics describe mistakes. */
export function parseSearchQuery(rawInput: string): ParsedSearchQuery {
  const raw = rawInput ?? "";
  if (raw.length > MAX_QUERY_LENGTH) {
    return {
      raw,
      ast: null,
      diagnostics: [
        {
          kind: "error",
          message: `Query is too long (maximum ${MAX_QUERY_LENGTH.toLocaleString("en-US")} characters).`,
          start: 0,
          end: raw.length,
        },
      ],
      highlights: [],
      chips: [],
      textScopes: ["meta"],
      preferredViews: [],
      requiresContent: false,
      hasTextLeaves: false,
      hasContentLeaves: false,
      hasInQualifier: false,
      active: false,
    };
  }

  const parser = new QueryParser(raw);
  const ast = parser.parse();

  let hasTextLeaves = false;
  let hasContentLeaves = false;
  let hasInQualifier = false;
  const inScopes: TextScope[] = [];
  const preferredViews: ContentView[] = [];

  walkQueryLeaves(ast, (leaf) => {
    switch (leaf.kind) {
      case "text":
        hasTextLeaves = true;
        break;
      case "strings":
        hasContentLeaves = true;
        addPreferred(preferredViews, "strings");
        break;
      case "json":
        hasContentLeaves = true;
        addPreferred(preferredViews, "json");
        break;
      case "hex":
        hasContentLeaves = true;
        addPreferred(preferredViews, "hex");
        break;
      case "in":
        hasInQualifier = true;
        for (const scope of leaf.scopes) {
          if (!inScopes.includes(scope)) inScopes.push(scope);
          if (scope !== "meta") addPreferred(preferredViews, scope);
        }
        break;
      default:
        break;
    }
  });

  const textScopes: TextScope[] = inScopes.length > 0 ? inScopes : ["meta"];
  const requiresContent =
    hasContentLeaves || (hasTextLeaves && textScopes.some((scope) => scope !== "meta"));

  return {
    raw,
    ast,
    diagnostics: parser.diagnostics,
    highlights: [...parser.highlights].sort((a, b) => a.start - b.start || a.end - b.end),
    chips: parser.chips,
    textScopes,
    preferredViews,
    requiresContent,
    hasTextLeaves,
    hasContentLeaves,
    hasInQualifier,
    active: ast !== null,
  };
}
