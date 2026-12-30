import { defaultTextStyle, hexToRgba, parseLegacyRuns } from "@shared/minecraft";
import type { Vec3 } from "vec3";
import type { HudPainter } from "../hud/HudPainter";
import { positionOf, type RenderContext } from "./context";
import { displayYaw } from "./displayEntities";
import { clamp, type ProjectedPoint, projectPoint, transformDisplayPoint } from "./geometry";
import {
  DISPLAY_ENTITY_NAMES,
  entityCategory,
  entityVisualHeight,
  readDisplayData,
  readNametag,
} from "./metadata";

function isOccluded(ctx: RenderContext, projected: ProjectedPoint, epsilon = 0.012): boolean {
  const x = Math.floor(projected.x);
  const y = Math.floor(projected.y);
  if (x < 0 || y < 0 || x >= ctx.frame.width || y >= ctx.frame.height) return false;
  const stored = ctx.frame.zbuffer[y * ctx.frame.width + x] ?? Number.POSITIVE_INFINITY;
  return stored < projected.depth - epsilon;
}

function argbToRgba(argb: number): [number, number, number, number] {
  const value = argb >>> 0;
  return [(value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff, (value >>> 24) & 0xff];
}

export function drawTextDisplays(ctx: RenderContext, painter: HudPainter): void {
  const items = [...ctx.textDisplays].sort((left, right) => right.distance - left.distance);
  const tanHalfFov = Math.tan((ctx.fov * Math.PI) / 360);
  for (const item of items) {
    const { entity, data, display, position, distance } = item;
    const maxDistance = Math.max(0, display.viewRange) * 64;
    if (maxDistance <= 0 || distance > maxDistance || distance < 0.05) continue;
    const anchorWorld = transformDisplayPoint(
      { x: 0, y: 0, z: 0 },
      display,
      displayYaw(ctx, entity, display),
      position,
    );
    const projected = projectPoint(ctx.vp, anchorWorld, ctx.frame.width, ctx.frame.height);
    if (!projected) continue;
    if (
      projected.x < -ctx.frame.width ||
      projected.x > ctx.frame.width * 2 ||
      projected.y < -ctx.frame.height ||
      projected.y > ctx.frame.height * 2
    ) {
      continue;
    }
    if (!data.seeThrough && isOccluded(ctx, projected)) continue;
    if (data.opacity <= 0) continue;
    const scaleY = Math.max(0.05, Math.abs(display.scale.y) || 1);
    const fontPixels =
      (0.025 * scaleY * ctx.frame.height) / (2 * tanHalfFov * Math.max(0.5, distance));
    const fontScale = clamp(Math.round(fontPixels), 1, 8);
    const lineHeight = 9 * fontScale;
    const runs = parseLegacyRuns(data.motd || data.text, defaultTextStyle({ color: "#FFFFFF" }));
    const metrics = painter.layoutStyled(runs, {
      fontScale,
      maxWidth: Math.max(24, data.lineWidth * fontScale),
    });
    if (metrics.lines.length === 0) continue;
    const maxLines = 16;
    const lineCount = Math.min(maxLines, metrics.lines.length);
    const blockHeight = lineCount * lineHeight;
    const top = projected.y - blockHeight;
    const anchorX = projected.x;
    const pad = fontScale;
    const background = argbToRgba(data.backgroundArgb);
    if (background[3] >= 26) {
      const bgLeft =
        data.alignment === "center"
          ? anchorX - metrics.width / 2 - pad
          : data.alignment === "right"
            ? anchorX - metrics.width - pad
            : anchorX - pad;
      painter.fillRect(
        bgLeft,
        top - pad,
        metrics.width + pad * 2,
        blockHeight + pad * 2,
        background,
      );
    }
    painter.drawStyledLines(metrics.lines.slice(0, maxLines), anchorX, top, {
      fontScale,
      align: data.alignment,
      shadow: data.shadow,
      lineHeight,
      maxLines,
      alpha: data.opacity,
    });
    ctx.result.textDisplays += 1;
  }
}

export function drawNametags(ctx: RenderContext, painter: HudPainter): void {
  if (ctx.nametags === "off") return;
  const candidates: Array<{
    entity: Record<string, any>;
    position: Vec3;
    motd: string;
    distance: number;
  }> = [];
  const entities = ctx.bot.entities;
  if (!entities || typeof entities !== "object") return;
  for (const entity of Object.values(entities) as Record<string, any>[]) {
    if (!entity || typeof entity !== "object") continue;
    if (!ctx.includeSelf && entity === ctx.bot.entity) continue;
    if (
      !ctx.includeSelf &&
      (entity.name === "player" || entity.type === "player") &&
      entity.username &&
      entity.username === ctx.bot.username
    ) {
      continue;
    }
    const position = positionOf(entity);
    if (!position) continue;
    const tag = readNametag(ctx.bot, entity, ctx.nametags);
    if (!tag?.motd) continue;
    const name = typeof entity.name === "string" ? entity.name.toLowerCase() : "unknown";
    const category = entityCategory(name);
    if (category === "marker" && tag.source !== "custom") continue;
    const display = DISPLAY_ENTITY_NAMES.has(name) ? readDisplayData(ctx.bot, entity) : null;
    let visualHeight = entityVisualHeight(ctx.bot, entity, display);
    if (name === "text_display" && display) {
      const scaleY = Math.abs(display.scale.y) || 1;
      visualHeight = Math.max(visualHeight, 0.45 * scaleY);
    }
    const distance = ctx.eye.distanceTo(position);
    if (distance > 96 || distance < 0.05) continue;
    if (display && display.viewRange > 0 && distance > display.viewRange * 64) continue;
    candidates.push({
      entity,
      position: position.offset(0, visualHeight + 0.28, 0),
      motd: tag.motd,
      distance,
    });
  }
  candidates.sort((left, right) => right.distance - left.distance);
  const fontScale = clamp(Math.round(ctx.frame.width / 640), 1, 3);
  const limit = 80;
  let drawn = 0;
  for (const candidate of candidates) {
    if (drawn >= limit) break;
    const projected = projectPoint(ctx.vp, candidate.position, ctx.frame.width, ctx.frame.height);
    if (!projected) continue;
    if (
      projected.x < -240 ||
      projected.x > ctx.frame.width + 240 ||
      projected.y < -60 ||
      projected.y > ctx.frame.height + 60
    ) {
      continue;
    }
    if (isOccluded(ctx, projected)) continue;
    const runs = parseLegacyRuns(candidate.motd, defaultTextStyle({ color: "#FFFFFF" }));
    const metrics = painter.layoutStyled(runs, {
      fontScale,
      maxWidth: Math.max(120, Math.round(ctx.frame.width * 0.42)),
    });
    if (metrics.lines.length === 0) continue;
    const maxLines = 3;
    const lineCount = Math.min(maxLines, metrics.lines.length);
    const lineHeight = 9 * fontScale;
    const textHeight = lineCount * lineHeight;
    const pad = 2 * fontScale;
    const width = metrics.width + pad * 2;
    const top = projected.y - textHeight - pad * 2;
    painter.fillRect(
      projected.x - width / 2,
      top,
      width,
      textHeight + pad * 2,
      hexToRgba("#000000", 132),
    );
    painter.drawStyledLines(metrics.lines.slice(0, maxLines), projected.x, top + pad, {
      fontScale,
      align: "center",
      shadow: true,
      lineHeight,
      maxLines,
    });
    drawn += 1;
  }
  ctx.result.nametags = drawn;
}
