import {
  hasBlockingDiagnostics,
  parseSearchQuery,
  type QueryLeaf,
  type QueryNode,
  resolveQualifierKey,
} from "@shared/search";
import {
  type FilterBuilderField,
  type FilterBuilderJoin,
  type FilterBuilderRow,
  nextBuilderRowId,
} from "./filterBuilderFields";

export * from "./filterBuilderFields";

function escapeQuoted(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/\r/g, "\\r");
}

function unescapeQuoted(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index] ?? "";
    if (char !== "\\") {
      result += char;
      continue;
    }
    const next = value[index + 1];
    if (next === undefined) break;
    index += 1;
    if (next === "n") result += "\n";
    else if (next === "t") result += "\t";
    else if (next === "r") result += "\r";
    else result += next;
  }
  return result;
}

function quoteIfNeeded(value: string, listSensitive = false, quoteColon = true): string {
  const needsQuotes = quoteColon ? /[\s()":]/.test(value) : /[\s()"]/.test(value);
  if (needsQuotes || value.startsWith("-") || /^(AND|OR|NOT)$/i.test(value)) {
    return `"${escapeQuoted(value)}"`;
  }
  if (listSensitive && value.includes(",")) return `"${escapeQuoted(value)}"`;
  return value;
}

function toRegexLiteral(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("/") && trimmed.lastIndexOf("/") > 0) return trimmed;
  return `/${trimmed.replace(/\//g, "\\/")}/`;
}

/** Turn builder rows into a query string; empty rows are skipped. */
export function builderRowsToQuery(
  rows: readonly FilterBuilderRow[],
  join: FilterBuilderJoin,
): string {
  const tokens: string[] = [];
  for (const row of rows) {
    const value = row.value.trim();
    const value2 = row.value2.trim();
    if (!value) continue;
    let token = "";
    switch (row.field) {
      case "text":
        token = row.mode === "regex" ? toRegexLiteral(value) : quoteIfNeeded(value);
        break;
      case "packet":
      case "channel":
        token =
          row.mode === "regex"
            ? `${row.field}:${toRegexLiteral(value)}`
            : `${row.field}:${quoteIfNeeded(value, true, false)}`;
        break;
      case "id":
        token = `id:${value}`;
        break;
      case "dir":
        token = `dir:${value}`;
        break;
      case "state":
        token = `state:${value}`;
        break;
      case "origin":
        token = `origin:${value}`;
        break;
      case "session":
        token = `session:${value}`;
        break;
      case "version":
        token =
          row.mode === "regex"
            ? `version:${toRegexLiteral(value)}`
            : `version:${quoteIfNeeded(value, true, false)}`;
        break;
      case "size":
        if (row.mode === "range") {
          if (!value2) continue;
          token = `size:${value}..${value2}`;
        } else if (row.mode === "exact") {
          token = `size:${value}`;
        } else {
          token = `size:${row.mode}${value}`;
        }
        break;
      case "strings":
      case "json":
        token =
          row.mode === "regex"
            ? `${row.field}:${toRegexLiteral(value)}`
            : `${row.field}:${quoteIfNeeded(value)}`;
        break;
      case "hex":
        if (row.mode === "text") token = `hex:"${escapeQuoted(value)}"`;
        else if (row.mode === "regex") token = `hex:${toRegexLiteral(value)}`;
        else token = `hex:${value}`;
        break;
    }
    if (!token) continue;
    tokens.push(row.negate ? `-${token}` : token);
  }
  return tokens.join(join === "any" ? " OR " : " AND ");
}

function tokenToRow(token: string, leaf: QueryLeaf, negated: boolean): FilterBuilderRow | null {
  const make = (
    field: FilterBuilderField,
    mode: string,
    value: string,
    value2 = "",
  ): FilterBuilderRow => {
    return {
      id: nextBuilderRowId(),
      field,
      negate: negated,
      mode,
      value,
      value2,
    };
  };

  // Plain text leaf: quoted literal, /regex/, or bare word.
  if (leaf.kind === "text") {
    if (token.startsWith('"') && token.endsWith('"')) {
      return make("text", "contains", unescapeQuoted(token.slice(1, -1)));
    }
    if (token.startsWith("/")) return make("text", "regex", token);
    return make("text", "contains", token);
  }
  if (leaf.kind === "in") return null;

  const colon = token.indexOf(":");
  if (colon <= 0) return null;
  const canonical = resolveQualifierKey(token.slice(0, colon));
  if (!canonical || canonical === "in") return null;
  const rest = token.slice(colon + 1);
  if (!rest) return null;
  const readText = (): string =>
    rest.startsWith('"') && rest.endsWith('"') ? unescapeQuoted(rest.slice(1, -1)) : rest;

  switch (canonical) {
    case "packet":
    case "channel":
    case "version":
      return rest.startsWith("/")
        ? make(canonical, "regex", rest)
        : make(canonical, "value", readText());
    case "strings":
    case "json":
      return rest.startsWith("/")
        ? make(canonical, "regex", rest)
        : make(canonical, "contains", readText());
    case "hex":
      if (rest.startsWith("/")) return make("hex", "regex", rest);
      if (rest.startsWith('"') && rest.endsWith('"')) {
        return make("hex", "text", unescapeQuoted(rest.slice(1, -1)));
      }
      return make("hex", "bytes", rest);
    case "size": {
      const range = /^(.+?)\s*\.\.\s*(.+)$/.exec(rest);
      if (range) return make("size", "range", (range[1] ?? "").trim(), (range[2] ?? "").trim());
      const comparator = /^(>=|<=|>|<)?(.*)$/.exec(rest);
      const operator = comparator?.[1] ?? "";
      const amount = (comparator?.[2] ?? "").trim();
      if (!amount) return null;
      return make("size", operator || "exact", amount);
    }
    case "id":
    case "session":
    case "dir":
    case "state":
    case "origin":
      return make(canonical, "value", readText());
  }
}

/**
 * Convert a flat AND/OR query made of builder-compatible leaves into rows.
 * Returns null for nested mixed logic, `in:` scopes, or invalid queries.
 */
export function queryToBuilderRows(
  query: string,
): { rows: FilterBuilderRow[]; join: FilterBuilderJoin } | null {
  const parsed = parseSearchQuery(query);
  if (hasBlockingDiagnostics(parsed) || !parsed.ast || parsed.hasInQualifier) return null;
  const flat: Array<{ leaf: QueryLeaf; negated: boolean }> = [];
  let join: FilterBuilderJoin | null = null;

  const collect = (node: QueryNode, negated: boolean): boolean => {
    switch (node.kind) {
      case "leaf":
        flat.push({ leaf: node.leaf, negated });
        return true;
      case "not":
        if (node.child.kind !== "leaf") return false;
        flat.push({ leaf: node.child.leaf, negated: !negated });
        return true;
      case "and": {
        if (join === "any") return false;
        join = "all";
        return node.children.every((child) => collect(child, negated));
      }
      case "or": {
        if (join === "all") return false;
        join = "any";
        return node.children.every((child) => collect(child, negated));
      }
    }
  };

  if (!collect(parsed.ast, false)) return null;
  if (flat.length === 0 || parsed.chips.length !== flat.length) return null;

  const rows: FilterBuilderRow[] = [];
  for (let index = 0; index < flat.length; index += 1) {
    const entry = flat[index];
    const chip = parsed.chips[index];
    if (!entry || !chip) return null;
    const row = tokenToRow(chip.label, entry.leaf, entry.negated);
    if (!row) return null;
    rows.push(row);
  }
  return { rows, join: join === "any" ? "any" : "all" };
}
