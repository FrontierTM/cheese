/**
 * Remove a chip range and repair dangling operators, negations, or empty
 * parentheses left behind, collapsing whitespace.
 */
interface MaskedQuotedText {
  text: string;

  restore(text: string): string;
}

/** Hide quoted literals behind placeholders so cleanup regexes cannot rewrite their contents. */
function maskQuotedText(source: string): MaskedQuotedText {
  const quotes: string[] = [];
  let masked = "";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    if (char !== '"') {
      masked += char;
      continue;
    }
    const start = index;
    index += 1;
    let escaped = false;
    while (index < source.length) {
      const current = source[index] ?? "";
      if (escaped) {
        escaped = false;
      } else if (current === "\\") {
        escaped = true;
      } else if (current === '"') {
        break;
      }
      index += 1;
    }
    const end = Math.min(source.length, index + 1);
    const token = source.slice(start, end);
    const placeholder = `\uE000${quotes.length}\uE001`;
    quotes.push(token);
    masked += placeholder;
  }
  return {
    text: masked,
    restore(text: string): string {
      return text.replace(/\uE000(\d+)\uE001/g, (whole, index: string) => {
        return quotes[Number(index)] ?? whole;
      });
    },
  };
}

export function removeQueryRange(raw: string, start: number, end: number): string {
  let removeStart = Math.max(0, start);
  const removeEnd = Math.max(removeStart, end);
  // Drop the negation prefix attached to this leaf (-term or NOT term).
  if (removeStart > 0 && raw[removeStart - 1] === "-") {
    const beforeMinus = removeStart >= 2 ? (raw[removeStart - 2] ?? "") : "";
    if (beforeMinus === "" || /[\s(]/.test(beforeMinus)) removeStart -= 1;
  }
  const notPrefix = /(^|[\s(])NOT\s+$/.exec(raw.slice(0, removeStart));
  if (notPrefix) removeStart = notPrefix.index + notPrefix[1]!.length;

  const masked = maskQuotedText(`${raw.slice(0, removeStart)} ${raw.slice(removeEnd)}`);
  let next = masked.text.replace(/\s+/g, " ").trim();
  for (let pass = 0; pass < 8; pass += 1) {
    const before = next;
    next = next
      .replace(/\(\s*(AND|OR)\s+/g, "(")
      .replace(/\s+(AND|OR)\s*\)/g, ")")
      .replace(/^\s*(AND|OR)\s+/g, "")
      .replace(/\s+(AND|OR)\s*$/g, "")
      .replace(/\b(AND|OR)\s+(?:AND|OR)\b/g, "$1")
      .replace(/(^|\s)(NOT|-)(?=\s*(?:$|\)|AND\b|OR\b))/g, "$1")
      .replace(/\(\s*(NOT|-)\s*\)/g, "()")
      .replace(/([^\s()])\(\s*\)(?=[^\s()])/g, "$1 ")
      .replace(/\(\s*\)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (next === before) break;
  }
  return masked.restore(next);
}
