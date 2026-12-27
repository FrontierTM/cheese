import { compileSearchRegex } from "./searchMatchers";
import { buildQualifierLeaf, type GenericValue } from "./searchQualifierLeaf";
import type {
  QueryChip,
  QueryDiagnostic,
  QueryDiagnosticKind,
  QueryHighlight,
  QueryHighlightKind,
  QueryNode,
} from "./searchTypes";
import { resolveQualifierKey } from "./searchTypes";
import { looksLikeHexToken, parseHexBytes, suggestQualifier } from "./searchValues";

/** Token reader and qualifier parser shared by the recursive query grammar. */
export class SearchQueryReader {
  protected pos = 0;
  protected readonly raw: string;
  protected readonly length: number;
  readonly diagnostics: QueryDiagnostic[] = [];
  readonly highlights: QueryHighlight[] = [];
  readonly chips: QueryChip[] = [];

  constructor(raw: string) {
    this.raw = raw;
    this.length = raw.length;
  }

  protected peekSnippet(): string {
    return this.raw.slice(this.pos, this.pos + 12).trim() || this.raw.slice(this.pos, this.pos + 1);
  }

  protected skipWs(): void {
    while (this.pos < this.length && /\s/.test(this.raw[this.pos] ?? "")) this.pos += 1;
  }

  protected highlight(start: number, end: number, kind: QueryHighlightKind): void {
    if (end > start) this.highlights.push({ start, end, kind });
  }

  protected diag(kind: QueryDiagnosticKind, message: string, start: number, end: number): void {
    const safeStart = Math.max(0, Math.min(start, this.length));
    const safeEnd = Math.max(safeStart, Math.min(end, this.length));
    this.diagnostics.push({ kind, message, start: safeStart, end: safeEnd });
  }

  protected error(kind: QueryDiagnosticKind, message: string, start: number, end: number): void {
    this.diag(kind, message, start, end);
    this.highlight(start, end, "error");
  }

  protected peekKeyword(keyword: string): boolean {
    if (!this.raw.startsWith(keyword, this.pos)) return false;
    const after = this.raw[this.pos + keyword.length];
    return after === undefined || /\s/.test(after) || after === "(" || after === ")";
  }

  protected consumeKeyword(keyword: string): boolean {
    if (!this.peekKeyword(keyword)) return false;
    const start = this.pos;
    this.pos += keyword.length;
    this.highlight(start, this.pos, "operator");
    return true;
  }

  protected readBareWord(): { value: string; start: number; end: number } | null {
    const start = this.pos;
    let cursor = this.pos;
    while (cursor < this.length) {
      const ch = this.raw[cursor] ?? "";
      if (/\s/.test(ch) || ch === "(" || ch === ")" || ch === ":") break;
      cursor += 1;
    }
    if (cursor === start) return null;
    this.pos = cursor;
    return { value: this.raw.slice(start, cursor), start, end: cursor };
  }

  protected readQuoted(): { value: string; end: number } | null {
    const start = this.pos;
    this.pos += 1;
    let value = "";
    while (this.pos < this.length) {
      const ch = this.raw[this.pos] ?? "";
      if (ch === "\\") {
        const next = this.raw[this.pos + 1];
        if (next === undefined) {
          this.pos = this.length;
          break;
        }
        if (next === "n") value += "\n";
        else if (next === "t") value += "\t";
        else if (next === "r") value += "\r";
        else value += next;
        this.pos += 2;
        continue;
      }
      if (ch === '"') {
        this.pos += 1;
        return { value, end: this.pos };
      }
      value += ch;
      this.pos += 1;
    }
    this.error("incomplete", 'Unterminated quoted text (add a closing ").', start, this.length);
    return null;
  }

  protected readRegex(): { regex: RegExp; source: string; flags: string; end: number } | null {
    const start = this.pos;
    this.pos += 1;
    let source = "";
    let closed = false;
    while (this.pos < this.length) {
      const ch = this.raw[this.pos] ?? "";
      if (ch === "\\") {
        const next = this.raw[this.pos + 1];
        if (next === undefined) {
          this.pos += 1;
          break;
        }
        source += ch + next;
        this.pos += 2;
        continue;
      }
      if (ch === "/") {
        this.pos += 1;
        closed = true;
        break;
      }
      source += ch;
      this.pos += 1;
    }
    if (!closed) {
      this.error(
        "incomplete",
        "Unterminated regular expression (close it with /).",
        start,
        this.length,
      );
      return null;
    }
    if (source.length === 0) {
      this.error("error", "Regex cannot be empty.", start, this.pos);
      return null;
    }
    let flags = "";
    while (this.pos < this.length && /[a-zA-Z]/.test(this.raw[this.pos] ?? "")) {
      flags += this.raw[this.pos];
      this.pos += 1;
    }
    const compiled = compileSearchRegex(source, flags);
    if (!compiled.ok) {
      this.error("error", compiled.message, start, this.pos);
      return null;
    }
    this.highlight(start, this.pos, "regex");
    return { regex: compiled.regex, source, flags: compiled.flags, end: this.pos };
  }

  private readGenericValue(key: string, tokenStart: number): GenericValue | null {
    if (
      this.pos >= this.length ||
      this.raw[this.pos] === ")" ||
      /\s/.test(this.raw[this.pos] ?? "")
    ) {
      this.error("incomplete", `Add a value after ${key}:.`, tokenStart, this.pos);
      return null;
    }
    const ch = this.raw[this.pos];
    if (ch === '"') {
      const valueStart = this.pos;
      const quoted = this.readQuoted();
      if (!quoted) return null;
      if (quoted.value.length === 0) {
        this.error("error", `Add a value after ${key}:.`, valueStart, quoted.end);
        return null;
      }
      this.highlight(valueStart, quoted.end, "string");
      return { type: "quoted", value: quoted.value, end: quoted.end };
    }
    if (ch === "/") {
      const compiled = this.readRegex();
      if (!compiled) return null;
      return {
        type: "regex",
        regex: compiled.regex,
        source: compiled.source,
        flags: compiled.flags,
        end: compiled.end,
      };
    }
    const valueStart = this.pos;
    let cursor = this.pos;
    while (cursor < this.length) {
      const current = this.raw[cursor] ?? "";
      if (/\s/.test(current) || current === "(" || current === ")") break;
      cursor += 1;
    }
    if (cursor === valueStart) {
      this.error("incomplete", `Add a value after ${key}:.`, tokenStart, cursor);
      return null;
    }
    this.pos = cursor;
    this.highlight(valueStart, cursor, "value");
    return { type: "bare", value: this.raw.slice(valueStart, cursor), end: cursor };
  }

  protected parseQualifier(keyRaw: string, tokenStart: number): QueryNode | null {
    const canonical = resolveQualifierKey(keyRaw);
    if (!canonical) {
      const end = this.skipUnknownValue();
      const suggestion = suggestQualifier(keyRaw);
      const message = suggestion
        ? `Unknown filter “${keyRaw}:”. Did you mean “${suggestion}:”?`
        : `Unknown filter “${keyRaw}:”. Try packet:, id:, dir:, state:, session:, version:, size:, in:, strings:, json:, or hex:.`;
      this.highlight(tokenStart, end, "error");
      this.diag("error", message, tokenStart, end);
      return null;
    }

    if (canonical === "hex") {
      return this.parseHexQualifier(tokenStart);
    }

    const value = this.readGenericValue(keyRaw, tokenStart);
    if (!value) return null;

    const leaf = buildQualifierLeaf(canonical, keyRaw, value, (message, kind = "error") => {
      this.highlight(tokenStart, value.end, "error");
      this.diag(kind, message, tokenStart, value.end);
      return null;
    });
    if (!leaf) return null;
    this.chips.push({
      start: tokenStart,
      end: value.end,
      label: this.raw.slice(tokenStart, value.end),
      filter: true,
    });
    return { kind: "leaf", leaf };
  }

  private skipUnknownValue(): number {
    if (this.pos >= this.length) return this.pos;
    const ch = this.raw[this.pos];
    if (ch === '"') {
      const quoted = this.readQuoted();
      return quoted?.end ?? this.pos;
    }
    if (ch === "/") {
      const compiled = this.readRegex();
      return compiled?.end ?? this.pos;
    }
    let cursor = this.pos;
    while (cursor < this.length) {
      const current = this.raw[cursor] ?? "";
      if (/\s/.test(current) || current === "(" || current === ")") break;
      cursor += 1;
    }
    this.pos = cursor;
    return cursor;
  }

  private parseHexQualifier(tokenStart: number): QueryNode | null {
    if (this.pos >= this.length) {
      this.error(
        "incomplete",
        "Add hex bytes, quoted text, or /regex/ after hex:.",
        tokenStart,
        this.pos,
      );
      return null;
    }
    const ch = this.raw[this.pos];
    if (ch === '"') {
      const quoted = this.readQuoted();
      if (!quoted) return null;
      if (quoted.value.length === 0) {
        this.error("error", "Quoted text after hex: cannot be empty.", tokenStart, quoted.end);
        return null;
      }
      this.highlight(tokenStart, quoted.end, "hex");
      this.chips.push({
        start: tokenStart,
        end: quoted.end,
        label: this.raw.slice(tokenStart, quoted.end),
        filter: true,
      });
      return { kind: "leaf", leaf: { kind: "hex", pattern: { type: "text", text: quoted.value } } };
    }
    if (ch === "/") {
      const compiled = this.readRegex();
      if (!compiled) return null;
      this.chips.push({
        start: tokenStart,
        end: compiled.end,
        label: this.raw.slice(tokenStart, compiled.end),
        filter: true,
      });
      return {
        kind: "leaf",
        leaf: {
          kind: "hex",
          pattern: {
            type: "regex",
            regex: compiled.regex,
            source: compiled.source,
            flags: compiled.flags,
          },
        },
      };
    }

    const parts: string[] = [];
    let end = tokenStart;
    let first = true;
    while (true) {
      const save = this.pos;
      this.skipWs();
      if (this.pos >= this.length) {
        this.pos = save;
        break;
      }
      const tokenStartPos = this.pos;
      let cursor = this.pos;
      while (cursor < this.length) {
        const current = this.raw[cursor] ?? "";
        if (/\s/.test(current) || current === "(" || current === ")") break;
        cursor += 1;
      }
      const token = this.raw.slice(tokenStartPos, cursor);
      if (!looksLikeHexToken(token)) {
        this.pos = save;
        if (first) {
          this.error(
            "error",
            'hex: expects bytes like 1a 02 ?? ff, quoted text like hex:"text", or /regex/.',
            tokenStart,
            cursor,
          );
          this.pos = cursor;
          return null;
        }
        break;
      }
      parts.push(token);
      end = cursor;
      this.pos = cursor;
      first = false;
      // Stop consuming once the next character is an operator/paren boundary or a qualifier key.
    }

    if (parts.length === 0) {
      this.error(
        "incomplete",
        "Add hex bytes, quoted text, or /regex/ after hex:.",
        tokenStart,
        this.pos,
      );
      return null;
    }

    const parsed = parseHexBytes(parts.join(" "));
    if (!parsed.ok || !parsed.pattern) {
      this.error("error", parsed.message ?? "Invalid hex pattern.", tokenStart, end);
      return null;
    }
    this.highlight(tokenStart, end, "hex");
    this.chips.push({
      start: tokenStart,
      end,
      label: this.raw.slice(tokenStart, end),
      filter: true,
    });
    return { kind: "leaf", leaf: { kind: "hex", pattern: parsed.pattern } };
  }
}
