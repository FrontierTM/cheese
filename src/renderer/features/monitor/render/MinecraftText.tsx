import { darkenMinecraftColor, type MinecraftTextRun } from "@shared/minecraft";
import type { CSSProperties } from "react";
import { cn } from "@/renderer/lib/ui/cn";

function runStyle(run: MinecraftTextRun, shadow: boolean): CSSProperties {
  const decorations = [
    run.style.underline ? "underline" : null,
    run.style.strike ? "line-through" : null,
  ].filter(Boolean);
  const shadowColor = run.style.shadowColor ?? darkenMinecraftColor(run.style.color);
  return {
    color: run.style.color,
    fontWeight: run.style.bold ? 700 : 400,
    fontStyle: run.style.italic ? "italic" : "normal",
    textDecorationLine: decorations.length > 0 ? decorations.join(" ") : undefined,
    textDecorationThickness: "0.12em",
    textUnderlineOffset: "0.16em",
    textShadow: shadow ? `0.09em 0.09em 0 ${shadowColor}` : undefined,
  };
}

/**
 * Render resolved Minecraft styled runs with the bundled Minecraft OTF font,
 * per-run colors/styles, and the vanilla 25%-brightness drop shadow.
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
      {runs.map((run, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: resolved run segments are immutable for the active packet scene
        <span key={`${index}-${run.text.length}`} style={runStyle(run, shadow)}>
          {run.text}
        </span>
      ))}
    </span>
  );
}
