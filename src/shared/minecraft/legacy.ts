import { MINECRAFT_COLORS } from "./colors";
import { appendTextRun, defaultTextStyle } from "./style";
import type { MinecraftTextRun, MinecraftTextStyle } from "./textTypes";

/**
 * Parse legacy `§` formatting, including `§x§r§r§g§g§b§b` and `§#RRGGBB`
 * hex colors, plus the common server-plugin `&#RRGGBB` hex shorthand.
 * Unknown codes are zero-width (servers use them as invisible scoreboard
 * suffixes). Color codes reset active decorations like vanilla.
 */
export function parseLegacyRunsCore(
  input: string,
  baseStyle: MinecraftTextStyle = defaultTextStyle(),
): MinecraftTextRun[] {
  if (!input) return [];
  const runs: MinecraftTextRun[] = [];
  const text = input.replace(/\r\n?/g, "\n");
  let style: MinecraftTextStyle = { ...baseStyle };

  const emit = (value: string) => {
    appendTextRun(runs, { text: value, style });
  };
  const setColor = (color: string) => {
    style = defaultTextStyle({ color, shadowColor: baseStyle.shadowColor });
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "&" && text[index + 1] === "#") {
      const hex = text.slice(index + 2, index + 8);
      if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        setColor(`#${hex.toUpperCase()}`);
        index += 7;
        continue;
      }
    }
    if (char !== "§") {
      if (char === "\t") emit("  ");
      else emit(char);
      continue;
    }
    if (index + 1 >= text.length) break;
    const code = text[index + 1]!.toLowerCase();

    if (code === "#" && /^[0-9a-fA-F]{6}$/.test(text.slice(index + 2, index + 8))) {
      setColor(`#${text.slice(index + 2, index + 8).toUpperCase()}`);
      index += 7;
      continue;
    }

    if (code === "x") {
      const sequence = text.slice(index, index + 14);
      if (/^§x(?:§[0-9a-fA-F]){6}$/i.test(sequence)) {
        let hex = "";
        for (let part = 0; part < 6; part += 1) {
          hex += text[index + 3 + part * 2] ?? "";
        }
        setColor(`#${hex.toUpperCase()}`);
        index += 13;
        continue;
      }
    }

    const palette = MINECRAFT_COLORS[code];
    if (palette) {
      setColor(palette);
      index += 1;
      continue;
    }
    if (code === "r") {
      style = { ...baseStyle };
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
    // Unknown codes are invisible in the client; consume the pair.
    index += 1;
  }
  return runs;
}
