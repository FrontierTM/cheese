import type { Frame } from "mineflayer-headless-render";
import type { ItemIconResolver } from "./itemIcons";
import {
  DEFAULT_TEXT_COLOR,
  hexToRgba,
  MINECRAFT_COLORS,
  parseMotd,
  type StyledChar,
  TEXT_SHADOW_COLOR,
} from "./motd";
import {
  glyphRows,
  PIXEL_FONT_ADVANCE,
  PIXEL_FONT_HEIGHT,
  PIXEL_FONT_LINE_HEIGHT,
  PIXEL_FONT_WIDTH,
} from "./pixelFont";

export type Rgba = [number, number, number, number];

export interface TextDrawOptions {
  color?: string;
  fontScale?: number;
  shadow?: boolean;
  align?: "left" | "center" | "right";
  maxWidth?: number;
  maxLines?: number;
  maxLinesMode?: "first" | "last";
  lineHeight?: number;
  /** Extra text/shadow opacity (0–255). Backgrounds are drawn by the caller. */
  alpha?: number;
}

export interface TextBlockMetrics {
  width: number;
  height: number;
  lineCount: number;
  lines: StyledChar[][];
}

export interface PainterOptions {
  scale: number;
  icons: ItemIconResolver;
}

/** Split MOTD text into wrapped visual lines of styled characters. */
export function wrapMotd(
  input: string,
  maxChars: number,
  baseColor = DEFAULT_TEXT_COLOR,
): StyledChar[][] {
  const styled = parseMotd(input, baseColor);
  const limit = Math.max(1, Math.floor(maxChars));
  const lines: StyledChar[][] = [[]];
  for (const char of styled) {
    if (char.char === "\n") {
      lines.push([]);
      continue;
    }
    let current = lines[lines.length - 1]!;
    if (current.length >= limit) {
      lines.push([]);
      current = lines[lines.length - 1]!;
      if (char.char === " ") continue;
    }
    current.push(char);
  }
  if (lines.length > 1) {
    const last = lines[lines.length - 1]!;
    if (last.length === 0) lines.pop();
  }
  return lines;
}

export function textCharsForWidth(width: number, fontScale = 1): number {
  return Math.max(1, Math.floor(width / (PIXEL_FONT_ADVANCE * fontScale)));
}

const COLOR_CODE_BY_HEX = new Map(
  Object.entries(MINECRAFT_COLORS).map(([code, hex]) => [hex.toUpperCase(), code]),
);

function isDefaultStyle(style: StyledChar["style"]): boolean {
  return (
    style.color.toUpperCase() === DEFAULT_TEXT_COLOR &&
    !style.bold &&
    !style.italic &&
    !style.underline &&
    !style.strike &&
    !style.obfuscated
  );
}

function encodeStyledLine(line: StyledChar[]): string {
  let output = "";
  let previous: StyledChar["style"] | null = null;
  for (const styled of line) {
    if (
      styled.char === "\n" ||
      !previous ||
      previous.color !== styled.style.color ||
      previous.bold !== styled.style.bold ||
      previous.italic !== styled.style.italic ||
      previous.underline !== styled.style.underline ||
      previous.strike !== styled.style.strike ||
      previous.obfuscated !== styled.style.obfuscated
    ) {
      if (isDefaultStyle(styled.style)) {
        if (previous && !isDefaultStyle(previous)) output += "\u00a7r";
      } else {
        output += "\u00a7r";
        output += `\u00a7${COLOR_CODE_BY_HEX.get(styled.style.color.toUpperCase()) ?? "f"}`;
        if (styled.style.bold) output += "\u00a7l";
        if (styled.style.italic) output += "\u00a7o";
        if (styled.style.underline) output += "\u00a7n";
        if (styled.style.strike) output += "\u00a7m";
        if (styled.style.obfuscated) output += "\u00a7k";
      }
      previous = styled.style;
    }
    output += styled.char;
  }
  return output;
}

export interface WrappedMotdLine {
  motd: string;
  length: number;
}

/** Wrap MOTD text while keeping its formatting, returning text + visible character length. */
export function wrapMotdLines(
  input: string,
  maxChars: number,
  baseColor = DEFAULT_TEXT_COLOR,
): WrappedMotdLine[] {
  return wrapMotd(input, maxChars, baseColor).map((line) => ({
    motd: encodeStyledLine(line),
    length: line.length,
  }));
}

export class HudPainter {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly icons: ItemIconResolver;
  private readonly data: Uint8ClampedArray;
  private readonly frameWidth: number;
  private readonly frameHeight: number;

  constructor(frame: Frame, options: PainterOptions) {
    this.scale = Math.max(1, Math.trunc(options.scale));
    this.width = frame.width / this.scale;
    this.height = frame.height / this.scale;
    this.icons = options.icons;
    this.data = frame.data;
    this.frameWidth = frame.width;
    this.frameHeight = frame.height;
  }

  color(hex: string, alpha = 255): Rgba {
    return hexToRgba(hex, alpha);
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgba): void {
    const left = Math.round(x * this.scale);
    const top = Math.round(y * this.scale);
    const right = Math.round((x + w) * this.scale);
    const bottom = Math.round((y + h) * this.scale);
    this.fillPhysical(left, top, right, bottom, color);
  }

  private fillPhysical(
    left: number,
    top: number,
    right: number,
    bottom: number,
    color: Rgba,
  ): void {
    const x0 = Math.max(0, Math.min(this.frameWidth, left));
    const y0 = Math.max(0, Math.min(this.frameHeight, top));
    const x1 = Math.max(0, Math.min(this.frameWidth, right));
    const y1 = Math.max(0, Math.min(this.frameHeight, bottom));
    if (x1 <= x0 || y1 <= y0) return;
    const [r, g, b, a] = color;
    const alpha = a / 255;
    const inverse = 1 - alpha;
    for (let py = y0; py < y1; py += 1) {
      let index = (py * this.frameWidth + x0) * 4;
      if (a >= 255) {
        for (let px = x0; px < x1; px += 1) {
          this.data[index] = r;
          this.data[index + 1] = g;
          this.data[index + 2] = b;
          this.data[index + 3] = 255;
          index += 4;
        }
      } else if (a > 0) {
        for (let px = x0; px < x1; px += 1) {
          this.data[index] = Math.round(r * alpha + this.data[index]! * inverse);
          this.data[index + 1] = Math.round(g * alpha + this.data[index + 1]! * inverse);
          this.data[index + 2] = Math.round(b * alpha + this.data[index + 2]! * inverse);
          this.data[index + 3] = 255;
          index += 4;
        }
      }
    }
  }

  bevelRect(x: number, y: number, w: number, h: number, fill: Rgba, light: Rgba, dark: Rgba): void {
    this.fillRect(x, y, w, h, fill);
    this.fillRect(x, y, w, 1, light);
    this.fillRect(x, y, 1, h, light);
    this.fillRect(x, y + h - 1, w, 1, dark);
    this.fillRect(x + w - 1, y, 1, h, dark);
  }

  drawSprite(
    rows: readonly string[],
    x: number,
    y: number,
    palette: Record<string, Rgba>,
    clip?: { x?: number; y?: number; width?: number; height?: number },
  ): void {
    const clipX = clip?.x ?? 0;
    const clipY = clip?.y ?? 0;
    const clipWidth = clip?.width ?? Number.POSITIVE_INFINITY;
    const clipHeight = clip?.height ?? Number.POSITIVE_INFINITY;
    for (let row = 0; row < rows.length; row += 1) {
      if (row < clipY || row >= clipY + clipHeight) continue;
      const line = rows[row]!;
      for (let col = 0; col < line.length; col += 1) {
        if (col < clipX || col >= clipX + clipWidth) continue;
        const color = palette[line[col]!];
        if (!color) continue;
        this.fillRect(x + col, y + row, 1, 1, color);
      }
    }
  }

  layoutText(
    text: string,
    options: Pick<TextDrawOptions, "color" | "fontScale" | "maxWidth"> = {},
  ): TextBlockMetrics {
    const fontScale = Math.max(1, Math.trunc(options.fontScale ?? 1));
    const maxChars =
      options.maxWidth === undefined
        ? Number.POSITIVE_INFINITY
        : Math.floor(options.maxWidth / (PIXEL_FONT_ADVANCE * fontScale));
    const lines = wrapMotd(text, maxChars, options.color ?? DEFAULT_TEXT_COLOR);
    const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
    return {
      lines,
      lineCount: lines.length,
      width: longest * PIXEL_FONT_ADVANCE * fontScale,
      height: lines.length * PIXEL_FONT_LINE_HEIGHT * fontScale,
    };
  }

  drawTextBlock(
    metrics: TextBlockMetrics,
    x: number,
    y: number,
    options: TextDrawOptions = {},
  ): void {
    const fontScale = Math.max(1, Math.trunc(options.fontScale ?? 1));
    const advance = PIXEL_FONT_ADVANCE * fontScale;
    const lineHeight = options.lineHeight ?? PIXEL_FONT_LINE_HEIGHT * fontScale;
    const shadow = options.shadow !== false;
    const align = options.align ?? "left";
    const sourceLines = metrics.lines;
    let lines = sourceLines;
    if (options.maxLines !== undefined && sourceLines.length > options.maxLines) {
      lines =
        options.maxLinesMode === "last"
          ? sourceLines.slice(sourceLines.length - options.maxLines)
          : sourceLines.slice(0, options.maxLines);
    }
    const opacity = Math.max(0, Math.min(255, options.alpha ?? 255)) / 255;
    const [shadowR, shadowG, shadowB] = hexToRgba(TEXT_SHADOW_COLOR, 210);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex]!;
      const lineWidth = line.length * advance;
      const startX = align === "center" ? x - lineWidth / 2 : align === "right" ? x - lineWidth : x;
      const lineY = y + lineIndex * lineHeight;
      for (let charIndex = 0; charIndex < line.length; charIndex += 1) {
        const styled = line[charIndex]!;
        const rows = glyphRows(styled.char);
        const charX = startX + charIndex * advance;
        const [colorR, colorG, colorB] = hexToRgba(styled.style.color);
        const color: Rgba = [colorR, colorG, colorB, Math.round(255 * opacity)];
        const shadowAlpha = Math.round(210 * opacity);
        if (shadow) {
          this.drawGlyph(
            rows,
            charX + fontScale,
            lineY + fontScale,
            fontScale,
            [shadowR, shadowG, shadowB, shadowAlpha],
            styled.style.bold,
          );
        }
        this.drawGlyph(rows, charX, lineY, fontScale, color, styled.style.bold);
        if (styled.style.underline) {
          this.fillRect(
            charX,
            lineY + (PIXEL_FONT_HEIGHT + 1) * fontScale,
            advance,
            fontScale,
            color,
          );
        }
        if (styled.style.strike) {
          this.fillRect(
            charX,
            lineY + Math.floor(PIXEL_FONT_HEIGHT / 2) * fontScale,
            advance,
            fontScale,
            color,
          );
        }
      }
    }
  }

  private drawGlyph(
    rows: readonly string[],
    x: number,
    y: number,
    fontScale: number,
    color: Rgba,
    bold: boolean,
  ): void {
    for (let row = 0; row < PIXEL_FONT_HEIGHT; row += 1) {
      const line = rows[row] ?? "";
      for (let col = 0; col < PIXEL_FONT_WIDTH; col += 1) {
        if (line[col] !== "#") continue;
        this.fillRect(x + col * fontScale, y + row * fontScale, fontScale, fontScale, color);
        if (bold) {
          this.fillRect(
            x + (col + 1) * fontScale,
            y + row * fontScale,
            fontScale,
            fontScale,
            color,
          );
        }
      }
    }
  }

  drawText(text: string, x: number, y: number, options: TextDrawOptions = {}): TextBlockMetrics {
    const metrics = this.layoutText(text, options);
    this.drawTextBlock(metrics, x, y, options);
    return metrics;
  }

  drawItem(itemName: string, x: number, y: number, size = 16): boolean {
    const icon = this.icons.resolve(itemName);
    if (!icon) return false;
    for (let py = 0; py < size; py += 1) {
      const sourceY = Math.min(icon.height - 1, Math.floor((py * icon.height) / size));
      for (let px = 0; px < size; px += 1) {
        const sourceX = Math.min(icon.width - 1, Math.floor((px * icon.width) / size));
        const sourceIndex = (sourceY * icon.width + sourceX) * 4;
        const alpha = icon.data[sourceIndex + 3] ?? 0;
        if (alpha === 0) continue;
        this.fillRect(x + px, y + py, 1, 1, [
          icon.data[sourceIndex] ?? 0,
          icon.data[sourceIndex + 1] ?? 0,
          icon.data[sourceIndex + 2] ?? 0,
          alpha,
        ]);
      }
    }
    return true;
  }
}
