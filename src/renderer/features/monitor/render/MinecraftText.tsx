import {
  darkenMinecraftColor,
  glyphWidth,
  type MinecraftTextRun,
  type MinecraftTextStyle,
} from "@shared/minecraft";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/renderer/lib/ui/cn";
import { resolveRendererGlyph } from "./minecraftFont";

const EM_PER_PIXEL = 1 / 9;

/** Convert a Minecraft logical pixel measurement to em units. */
function px(value: number): string {
  return `${Number((value * EM_PER_PIXEL).toFixed(5))}em`;
}

function runGlowStyle(style: MinecraftTextStyle, shadow: boolean): string | undefined {
  const filters: string[] = [];
  if (style.bold) {
    // Vanilla bold repeats the glyph one logical pixel to the right.
    filters.push(`drop-shadow(${px(1)} 0 0 ${style.color})`);
  }
  if (shadow) {
    const shadowColor = style.shadowColor ?? darkenMinecraftColor(style.color);
    filters.push(`drop-shadow(${px(1)} ${px(1)} 0 ${shadowColor})`);
  }
  return filters.length > 0 ? filters.join(" ") : undefined;
}

function runLineStyle(style: MinecraftTextStyle): CSSProperties {
  const backgrounds: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];
  if (style.underline) {
    backgrounds.push("linear-gradient(currentColor, currentColor)");
    sizes.push(`100% ${px(1)}`);
    positions.push("0 100%");
  }
  if (style.strike) {
    backgrounds.push("linear-gradient(currentColor, currentColor)");
    sizes.push(`100% ${px(1)}`);
    positions.push("0 50%");
  }
  if (backgrounds.length === 0) return {};
  return {
    backgroundImage: backgrounds.join(", "),
    backgroundSize: sizes.join(", "),
    backgroundPosition: positions.join(", "),
    backgroundRepeat: "no-repeat",
  };
}

function Glyph({
  codePoint,
  style,
  shadow,
  glyphKey,
}: {
  codePoint: number;
  style: MinecraftTextStyle;
  shadow: boolean;
  glyphKey: string;
}): ReactNode {
  const glyph = resolveRendererGlyph(codePoint);
  const glyphStyle = style;
  const boldAdvance = glyphStyle.bold ? 1 : 0;
  if (!glyph) {
    const advance = glyphWidth(String.fromCodePoint(codePoint)) + boldAdvance;
    const filters = runGlowStyle(glyphStyle, shadow);
    return (
      <span
        key={glyphKey}
        className="mc-glyph-cell"
        style={{
          position: "relative",
          display: "inline-block",
          width: px(advance),
          height: px(8),
          verticalAlign: px(-1),
          color: glyphStyle.color,
          ...runLineStyle(glyphStyle),
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: px(5),
            height: px(7),
            boxSizing: "border-box",
            border: `${px(1)} solid currentColor`,
            ...(filters ? { filter: filters } : {}),
          }}
        />
      </span>
    );
  }
  const { imageUrl, sheetWidth, sheetHeight, sourceX, sourceY, cellWidth, cellHeight, ascent } =
    glyph;
  const filters = runGlowStyle(glyphStyle, shadow);
  const maskStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: px(7 - ascent),
    width: px(cellWidth),
    height: px(cellHeight),
    backgroundColor: "currentColor",
    WebkitMaskImage: `url("${imageUrl}")`,
    WebkitMaskRepeat: "no-repeat",
    WebkitMaskSize: `${px(sheetWidth)} ${px(sheetHeight)}`,
    WebkitMaskPosition: `${px(-sourceX)} ${px(-sourceY)}`,
    ...(filters ? { filter: filters } : {}),
    ...(glyphStyle.italic ? { transform: "skewX(-14deg)", transformOrigin: "0 100%" } : {}),
  };
  return (
    <span
      key={glyphKey}
      className="mc-glyph-cell"
      style={{
        position: "relative",
        display: "inline-block",
        width: px(glyph.advance + boldAdvance),
        height: px(8),
        verticalAlign: px(-1),
        color: glyphStyle.color,
        ...runLineStyle(glyphStyle),
      }}
    >
      <span aria-hidden="true" style={maskStyle} />
    </span>
  );
}

function renderRuns(runs: readonly MinecraftTextRun[], shadow: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  runs.forEach((run, runIndex) => {
    const glyphStyle = run.style;
    const boldAdvance = glyphStyle.bold ? 1 : 0;
    let charIndex = 0;
    for (const char of run.text) {
      const key = `run-${runIndex}-${charIndex}`;
      charIndex += 1;
      if (char === "\n") {
        nodes.push(<br key={key} />);
        continue;
      }
      if (char === " " || char === "\t") {
        const count = char === "\t" ? 2 : 1;
        for (let spaceIndex = 0; spaceIndex < count; spaceIndex += 1) {
          nodes.push(
            <span
              key={`${key}-space-${spaceIndex}`}
              style={{
                display: "inline-block",
                width: px(glyphWidth(" ") + boldAdvance),
                height: px(8),
                verticalAlign: px(-1),
              }}
            />,
          );
        }
        continue;
      }
      if (glyphWidth(char) === 0) continue;
      const codePoint = char.codePointAt(0);
      if (codePoint === undefined) continue;
      nodes.push(
        <Glyph key={key} glyphKey={key} codePoint={codePoint} style={glyphStyle} shadow={shadow} />,
      );
    }
  });
  return nodes;
}

/**
 * Render resolved Minecraft styled runs with the actual vanilla bitmap glyph
 * sheets (ascii, accented, nonlatin European) and the half-scale Unifont BMP
 * fallback, matching what the in-game software HUD draws.
 */
export function MinecraftText({
  runs,
  className,
  shadow = true,
  style,
}: {
  runs: readonly MinecraftTextRun[];
  className?: string;
  shadow?: boolean;
  style?: CSSProperties;
}) {
  return (
    <span className={cn("mc-preview-text", className)} style={style}>
      {renderRuns(runs, shadow)}
    </span>
  );
}
