import {
  codePointWidth,
  darkenMinecraftColor,
  hexToRgba,
  MINECRAFT_FONT_HEIGHT,
  MINECRAFT_LINE_HEIGHT,
  type MinecraftStyledLine,
  type MinecraftTextRun,
  type MinecraftTextStyle,
  measureRunsWidth,
  splitRunsToLines,
  wrapStyledRuns,
} from "@shared/minecraft";
import type { Frame } from "mineflayer-headless-render";
import { FALLBACK_GLYPH_HEIGHT, FALLBACK_GLYPH_WIDTH, glyphRows } from "./fallbackGlyphs";
import { type FontAtlasGlyph, getMinecraftFontAtlas } from "./fontAtlas";
import type { ItemIconResolver } from "./itemIcons";

export type Rgba = [number, number, number, number];

interface StyledTextMetrics {
  /** Wrapped lines of styled runs using vanilla glyph metrics. */
  width: number;
  height: number;
  lineCount: number;
  lines: MinecraftStyledLine[];
}

interface StyledTextDrawOptions {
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

interface PainterOptions {
  scale: number;
  icons: ItemIconResolver;
}

const BASELINE_PX = MINECRAFT_FONT_HEIGHT - 1;

function shadowColorFor(style: MinecraftTextStyle, opacity: number): Rgba {
  const alpha = Math.round(255 * opacity);
  return hexToRgba(style.shadowColor ?? darkenMinecraftColor(style.color), alpha);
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

  /* ------------------------------------------------------------------ */
  /* Vanilla font rendering for rich styled runs                         */
  /* ------------------------------------------------------------------ */

  layoutStyled(
    runs: readonly MinecraftTextRun[],
    options: Pick<StyledTextDrawOptions, "fontScale" | "maxWidth"> = {},
  ): StyledTextMetrics {
    const fontScale = Math.max(1, Math.trunc(options.fontScale ?? 1));
    const lines =
      options.maxWidth === undefined
        ? splitRunsToLines(runs)
        : wrapStyledRuns(runs, Math.max(1, options.maxWidth / fontScale));
    const width = lines.reduce((max, line) => Math.max(max, measureRunsWidth(line, fontScale)), 0);
    return {
      lines,
      lineCount: lines.length,
      width,
      height: lines.length * MINECRAFT_LINE_HEIGHT * fontScale,
    };
  }

  drawStyledLines(
    lines: readonly MinecraftStyledLine[],
    x: number,
    y: number,
    options: StyledTextDrawOptions = {},
  ): void {
    const fontScale = Math.max(1, Math.trunc(options.fontScale ?? 1));
    const lineHeight = options.lineHeight ?? MINECRAFT_LINE_HEIGHT * fontScale;
    const shadow = options.shadow !== false;
    const align = options.align ?? "left";
    let visibleLines = lines;
    if (options.maxLines !== undefined && lines.length > options.maxLines) {
      visibleLines =
        options.maxLinesMode === "last"
          ? lines.slice(lines.length - options.maxLines)
          : lines.slice(0, options.maxLines);
    }
    const opacity = Math.max(0, Math.min(255, options.alpha ?? 255)) / 255;
    const atlas = getMinecraftFontAtlas();

    for (let lineIndex = 0; lineIndex < visibleLines.length; lineIndex += 1) {
      const line = visibleLines[lineIndex]!;
      const lineWidth = measureRunsWidth(line, fontScale);
      const startX = align === "center" ? x - lineWidth / 2 : align === "right" ? x - lineWidth : x;
      const lineY = y + lineIndex * lineHeight;
      if (shadow) {
        this.drawStyledLinePass(line, startX, lineY, fontScale, opacity, atlas, true);
      }
      this.drawStyledLinePass(line, startX, lineY, fontScale, opacity, atlas, false);
    }
  }

  private drawStyledLinePass(
    line: MinecraftStyledLine,
    startX: number,
    lineY: number,
    fontScale: number,
    opacity: number,
    atlas: ReturnType<typeof getMinecraftFontAtlas>,
    shadow: boolean,
  ): void {
    let penX = startX;
    const offset = shadow ? fontScale : 0;
    for (const run of line) {
      const style = run.style;
      const color = shadow
        ? shadowColorFor(style, opacity)
        : hexToRgba(style.color, Math.round(255 * opacity));
      const runStart = penX;
      for (const char of run.text) {
        const advance = codePointWidth(char, style) * fontScale;
        if (advance <= 0) continue;
        if (char !== " " && char !== "\t") {
          const glyph = atlas?.glyph(char) ?? null;
          if (glyph) {
            const glyphTop = lineY + (BASELINE_PX - glyph.ascent) * fontScale + offset;
            this.drawAtlasGlyph(glyph, penX + offset, glyphTop, fontScale, color, style);
          } else {
            this.drawFallbackGlyph(char, penX + offset, lineY + offset, fontScale, color, style);
          }
        }
        penX += advance;
      }
      if (style.underline || style.strike) {
        const runWidth = penX - runStart;
        if (style.underline) {
          this.fillRect(
            runStart + offset,
            lineY + MINECRAFT_FONT_HEIGHT * fontScale + offset,
            runWidth,
            fontScale,
            color,
          );
        }
        if (style.strike) {
          this.fillRect(
            runStart + offset,
            lineY + 4 * fontScale + offset,
            runWidth,
            fontScale,
            color,
          );
        }
      }
    }
  }

  private drawAtlasGlyph(
    glyph: FontAtlasGlyph,
    x: number,
    y: number,
    fontScale: number,
    color: Rgba,
    style: MinecraftTextStyle,
  ): void {
    for (let row = 0; row < glyph.height; row += 1) {
      const italicShift = style.italic ? Math.floor((glyph.ascent - 1 - row) / 2) : 0;
      for (let col = 0; col < glyph.width; col += 1) {
        const coverage = glyph.pixels[row * glyph.width + col] ?? 0;
        if (coverage <= 0) continue;
        const pixelColor: Rgba =
          coverage >= 255
            ? color
            : [color[0], color[1], color[2], Math.round((color[3] * coverage) / 255)];
        const px = x + (col + italicShift) * fontScale;
        const py = y + row * fontScale;
        this.fillRect(px, py, fontScale, fontScale, pixelColor);
        if (style.bold) {
          this.fillRect(px + fontScale, py, fontScale, fontScale, pixelColor);
        }
      }
    }
  }

  private drawMissingGlyph(x: number, y: number, fontScale: number, color: Rgba): void {
    this.fillRect(x, y, FALLBACK_GLYPH_WIDTH * fontScale, fontScale, color);
    this.fillRect(
      x,
      y + (FALLBACK_GLYPH_HEIGHT - 1) * fontScale,
      FALLBACK_GLYPH_WIDTH * fontScale,
      fontScale,
      color,
    );
    this.fillRect(x, y, fontScale, FALLBACK_GLYPH_HEIGHT * fontScale, color);
    this.fillRect(
      x + (FALLBACK_GLYPH_WIDTH - 1) * fontScale,
      y,
      fontScale,
      FALLBACK_GLYPH_HEIGHT * fontScale,
      color,
    );
  }

  private drawFallbackGlyph(
    char: string,
    x: number,
    y: number,
    fontScale: number,
    color: Rgba,
    style: MinecraftTextStyle,
  ): void {
    const rows = glyphRows(char);
    if (!rows) {
      this.drawMissingGlyph(x, y, fontScale, color);
      return;
    }
    for (let row = 0; row < FALLBACK_GLYPH_HEIGHT; row += 1) {
      const line = rows[row] ?? "";
      const italicShift = style.italic ? Math.floor((7 - row) / 2) : 0;
      for (let col = 0; col < FALLBACK_GLYPH_WIDTH; col += 1) {
        if (line[col] !== "#") continue;
        const px = x + (col + italicShift) * fontScale;
        const py = y + row * fontScale;
        this.fillRect(px, py, fontScale, fontScale, color);
        if (style.bold) {
          this.fillRect(px + fontScale, py, fontScale, fontScale, color);
        }
      }
    }
  }

  drawStyledText(
    runs: readonly MinecraftTextRun[],
    x: number,
    y: number,
    options: StyledTextDrawOptions = {},
  ): StyledTextMetrics {
    const metrics = this.layoutStyled(runs, options);
    this.drawStyledLines(metrics.lines, x, y, options);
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
