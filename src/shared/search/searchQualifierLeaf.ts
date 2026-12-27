import type {
  PacketDirection,
  PacketProvenanceKind,
  ProtocolState,
} from "@shared/contracts/models";
import { compileGlob, literalMatcher, regexMatcher } from "./searchMatchers";
import type {
  QualifierKey,
  QueryDiagnosticKind,
  QueryLeaf,
  StringMatcher,
  TextScope,
} from "./searchTypes";
import { TEXT_SCOPES } from "./searchTypes";
import {
  DIRECTION_VALUES,
  ID_MESSAGE,
  ORIGIN_VALUES,
  parseIdValue,
  parseNumericRanges,
  parseSessionValue,
  parseSizeRanges,
  SCOPE_VALUES,
  SESSION_MESSAGE,
  SIZE_MESSAGE,
  STATE_VALUES,
} from "./searchValues";

export type GenericValue =
  | { type: "quoted"; value: string; end: number }
  | { type: "bare"; value: string; end: number }
  | { type: "regex"; regex: RegExp; source: string; flags: string; end: number };

/**
 * Build one qualifier leaf from an already-tokenized value. The parser passes
 * a `fail` callback so diagnostics and highlight ranges stay parser-owned.
 */
export function buildQualifierLeaf(
  key: QualifierKey,
  keyRaw: string,
  value: GenericValue,
  fail: (message: string, kind?: QueryDiagnosticKind) => null,
): QueryLeaf | null {
  const listItems = (): string[] | null => {
    if (value.type === "regex") return null;
    if (value.type === "quoted") return [value.value];
    const items = value.value.split(",");
    if (items.some((item) => item.trim().length === 0)) return null;
    return items.map((item) => item.trim());
  };

  switch (key) {
    case "packet":
    case "channel":
    case "version": {
      if (value.type === "regex") {
        return {
          kind: key,
          matchers: [regexMatcher(value.regex, value.source, value.flags)],
        };
      }
      const items = listItems() ?? [];
      const matchers: StringMatcher[] = [];
      for (const item of items) {
        if (item.length === 0) {
          return fail(`Add a value after ${keyRaw}:.`, "incomplete");
        }
        if (value.type === "bare" && /[*?]/.test(item)) {
          const glob = compileGlob(item);
          if (!glob.ok) return fail(glob.message);
          matchers.push({
            type: "glob",
            pattern: item,
            lower: item.toLowerCase(),
            regex: glob.regex,
          });
        } else {
          matchers.push(literalMatcher(item));
        }
      }
      if (matchers.length === 0) return fail(`Add a value after ${keyRaw}:.`, "incomplete");
      return { kind: key, matchers };
    }

    case "strings":
    case "json": {
      if (value.type === "regex") {
        return { kind: key, matcher: regexMatcher(value.regex, value.source, value.flags) };
      }
      return { kind: key, matcher: literalMatcher(value.value) };
    }

    case "id": {
      if (value.type === "regex") return fail(ID_MESSAGE);
      const items = listItems();
      if (!items) return fail(ID_MESSAGE);
      const parsed = parseNumericRanges(
        items.join(","),
        (text) => {
          const result = parseIdValue(text);
          return result.ok && Number.isSafeInteger(result.value) && result.value >= 0
            ? result.value
            : null;
        },
        ID_MESSAGE,
      );
      return parsed.ok ? { kind: "id", ranges: parsed.ranges } : fail(parsed.message);
    }

    case "session": {
      if (value.type === "regex") return fail(SESSION_MESSAGE);
      const items = listItems();
      if (!items) return fail(SESSION_MESSAGE);
      const parsed = parseNumericRanges(items.join(","), parseSessionValue, SESSION_MESSAGE);
      return parsed.ok ? { kind: "session", ranges: parsed.ranges } : fail(parsed.message);
    }

    case "size": {
      if (value.type === "regex") return fail(SIZE_MESSAGE);
      const parsed = parseSizeRanges(value.value);
      return parsed.ok ? { kind: "size", ranges: parsed.ranges } : fail(parsed.message);
    }

    case "dir": {
      if (value.type === "regex")
        return fail("dir: expects in or out (comma lists like in,out work).");
      const items = listItems();
      if (!items) return fail("dir: expects in or out (comma lists like in,out work).");
      const directions: PacketDirection[] = [];
      for (const item of items) {
        const mapped = DIRECTION_VALUES[item.toLowerCase()];
        if (!mapped)
          return fail(`Unknown direction “${item}”. Use in (incoming) or out (outgoing).`);
        if (!directions.includes(mapped)) directions.push(mapped);
      }
      return { kind: "dir", directions };
    }

    case "state": {
      if (value.type === "regex") {
        return fail("state: expects handshake, status, login, configuration, or play.");
      }
      const items = listItems();
      if (!items) return fail("state: expects handshake, status, login, configuration, or play.");
      const states: ProtocolState[] = [];
      for (const item of items) {
        const mapped = STATE_VALUES[item.toLowerCase()];
        if (!mapped) {
          return fail(
            `Unknown state “${item}”. Use handshake, status, login, configuration, or play.`,
          );
        }
        if (!states.includes(mapped)) states.push(mapped);
      }
      return { kind: "state", states };
    }

    case "origin": {
      if (value.type === "regex") {
        return fail("origin: expects relayed, generated, rewritten, or proxy.");
      }
      const items = listItems();
      if (!items) return fail("origin: expects relayed, generated, rewritten, or proxy.");
      const provenances: PacketProvenanceKind[] = [];
      for (const item of items) {
        const mapped = ORIGIN_VALUES[item.toLowerCase()];
        if (!mapped) {
          return fail(`Unknown origin “${item}”. Use relayed, generated, rewritten, or proxy.`);
        }
        for (const kind of mapped) {
          if (!provenances.includes(kind)) provenances.push(kind);
        }
      }
      return { kind: "origin", provenances };
    }

    case "in": {
      if (value.type === "regex") {
        return fail("in: expects strings, json, hex, meta, or all (comma lists work).");
      }
      const items = listItems();
      if (!items) return fail("in: expects strings, json, hex, meta, or all (comma lists work).");
      const scopes: TextScope[] = [];
      for (const item of items) {
        const mapped = SCOPE_VALUES[item.toLowerCase()];
        if (!mapped) {
          return fail(`Unknown search scope “${item}”. Use strings, json, hex, meta, or all.`);
        }
        if (mapped === "all") {
          for (const scope of TEXT_SCOPES) if (!scopes.includes(scope)) scopes.push(scope);
        } else if (!scopes.includes(mapped)) {
          scopes.push(mapped);
        }
      }
      return { kind: "in", scopes };
    }

    case "hex":
      return null;
  }
}
