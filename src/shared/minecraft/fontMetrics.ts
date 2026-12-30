import { findMinecraftBitmapGlyph, MINECRAFT_SPACE_ADVANCE } from "./defaultFont";
import type { MinecraftTextStyle } from "./textTypes";

export const MINECRAFT_FONT_HEIGHT = 8;
export const MINECRAFT_LINE_HEIGHT = 9;

function isZeroWidthCodePoint(cp: number): boolean {
  return (
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0x200e ||
    cp === 0x200f ||
    cp === 0x2060 ||
    cp === 0xfeff ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef) ||
    (cp >= 0xe0020 && cp <= 0xe007f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff)
  );
}

export function glyphWidth(codePoint: string): number {
  const cp = codePoint.codePointAt(0);
  if (cp === undefined) return 0;
  if (isZeroWidthCodePoint(cp)) return 0;
  const bitmap = findMinecraftBitmapGlyph(cp);
  if (bitmap) return bitmap.advance;
  if (cp === 0x20) return MINECRAFT_SPACE_ADVANCE;
  // Wide CJK/full-width ranges and visual emoji symbols use a glyph cell plus
  // spacing; other code points rendered by the Unifont fallback use the common
  // half-width advance.
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  ) {
    return 9;
  }
  return 6;
}

/** Advance of one code point including the bold pixel, matching vanilla. */
export function codePointWidth(
  codePoint: string,
  style?: Pick<MinecraftTextStyle, "bold">,
): number {
  if (codePoint === "\n" || codePoint === "\r") return 0;
  const width = glyphWidth(codePoint);
  if (width === 0) return 0;
  return width + (style?.bold ? 1 : 0);
}

export function measureTextWidth(
  text: string,
  style?: Pick<MinecraftTextStyle, "bold">,
  scale = 1,
): number {
  let total = 0;
  for (const char of text) total += codePointWidth(char, style);
  return total * scale;
}

export function measureRunsWidth(
  runs: readonly { text: string; style: Pick<MinecraftTextStyle, "bold"> }[],
  scale = 1,
): number {
  let total = 0;
  for (const run of runs) total += measureTextWidth(run.text, run.style, 1);
  return total * scale;
}
