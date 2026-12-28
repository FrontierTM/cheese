export interface TextStyle {
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  obfuscated: boolean;
}

export interface StyledChar {
  char: string;
  style: TextStyle;
}

export const MINECRAFT_COLORS: Record<string, string> = {
  "0": "#000000",
  "1": "#0000AA",
  "2": "#00AA00",
  "3": "#00AAAA",
  "4": "#AA0000",
  "5": "#AA00AA",
  "6": "#FFAA00",
  "7": "#AAAAAA",
  "8": "#555555",
  "9": "#5555FF",
  a: "#55FF55",
  b: "#55FFFF",
  c: "#FF5555",
  d: "#FF55FF",
  e: "#FFFF55",
  f: "#FFFFFF",
};

export const DEFAULT_TEXT_COLOR = "#FFFFFF";
export const TEXT_SHADOW_COLOR = "#3F3F3F";

function defaultStyle(color: string): TextStyle {
  return {
    color,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    obfuscated: false,
  };
}

/** Parse legacy § formatting into styled characters, preserving newlines. */
export function parseMotd(input: string, baseColor = DEFAULT_TEXT_COLOR): StyledChar[] {
  const chars: StyledChar[] = [];
  let style = defaultStyle(baseColor);
  const text = input.replace(/\r\n?/g, "\n");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "\u00a7" && index + 1 < text.length) {
      const code = text[index + 1]!.toLowerCase();
      if (code === "#" && /^[0-9a-fA-F]{6}$/.test(text.slice(index + 2, index + 8))) {
        style = defaultStyle(`#${text.slice(index + 2, index + 8).toUpperCase()}`);
        index += 7;
        continue;
      }
      const color = MINECRAFT_COLORS[code];
      if (color) {
        style = defaultStyle(color);
        index += 1;
        continue;
      }
      if (code === "r") {
        style = defaultStyle(baseColor);
        index += 1;
        continue;
      }
      if (code === "l" || code === "o" || code === "n" || code === "m" || code === "k") {
        const next = { ...style };
        if (code === "l") next.bold = true;
        else if (code === "o") next.italic = true;
        else if (code === "n") next.underline = true;
        else if (code === "m") next.strike = true;
        else next.obfuscated = true;
        style = next;
        index += 1;
        continue;
      }
      // Unknown formatting codes are zero-width in the client; servers use them
      // as invisible suffixes to make scoreboard lines unique.
      index += 1;
      continue;
    }
    if (char === "\n") {
      chars.push({ char: "\n", style });
      continue;
    }
    if (char === "\t") {
      chars.push({ char: " ", style }, { char: " ", style });
      continue;
    }
    chars.push({ char, style });
  }
  return chars;
}

export function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const normalized = hex.replace("#", "");
  const value =
    normalized.length === 3
      ? normalized
          .split("")
          .map((part) => part + part)
          .join("")
      : normalized.padEnd(6, "f").slice(0, 6);
  const parsed = Number.parseInt(value, 16);
  if (!Number.isFinite(parsed)) return [255, 255, 255, alpha];
  return [(parsed >> 16) & 0xff, (parsed >> 8) & 0xff, parsed & 0xff, alpha];
}
