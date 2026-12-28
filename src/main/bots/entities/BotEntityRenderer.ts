import { Vec3 } from "vec3";
import { HudPainter } from "../hud/HudPainter";
import type { ItemIconResolver } from "../hud/itemIcons";
import type { MineflayerBot, NametagMode } from "../types";
import { cameraBasis, type UpstreamRenderAssets } from "./blockModels";
import {
  type EntityRenderResult,
  entityLight,
  type FrameLike,
  fallbackBox,
  positionOf,
  type RenderContext,
  renderModeledEntity,
} from "./context";
import {
  renderBlockDisplay,
  renderItemDisplay,
  renderTextDisplayGeometry,
} from "./displayEntities";
import type { HeadlessRendererInternals } from "./internals";
import {
  DISPLAY_ENTITY_NAMES,
  entityCategory,
  isEntityInvisible,
  PHYSICS_ENTITY_NAMES,
  readDisplayData,
} from "./metadata";
import { renderPhysicsEntity } from "./physicsEntities";
import { renderDecoration, renderVehicle } from "./vehiclesDecorations";
import { drawNametags, drawTextDisplays } from "./worldLabels";

export type { EntityRenderResult, FrameLike } from "./context";

export interface BotEntityRenderOptions {
  bot: MineflayerBot;
  frame: FrameLike;
  vp: Float32Array;
  assets: UpstreamRenderAssets;
  internals: HeadlessRendererInternals;
  version: string;
  rendererVersion: string;
  bedrockReady: boolean;
  includeSelf: boolean;
  nametags: NametagMode;
  fov: number;
  now: number;
  icons: ItemIconResolver;
}

function renderRegularEntity(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  if (name === "giant" && renderModeledEntity(ctx, entity, "zombie", 6)) return;
  if (name === "illusioner" && renderModeledEntity(ctx, entity, "evoker")) return;
  if (renderModeledEntity(ctx, entity, name)) return;
  fallbackBox(ctx, entity, position, entityLight(ctx, entity));
  ctx.result.proxies += 1;
}

function renderEntityGeometry(ctx: RenderContext): void {
  const entities = ctx.bot.entities;
  if (!entities || typeof entities !== "object") return;
  for (const entity of Object.values(entities) as Record<string, any>[]) {
    if (!entity || typeof entity !== "object") continue;
    if (!ctx.includeSelf) {
      if (entity === ctx.bot.entity) continue;
      if (
        (entity.name === "player" || entity.type === "player") &&
        entity.username &&
        entity.username === ctx.bot.username
      ) {
        continue;
      }
    }
    const position = positionOf(entity);
    if (!position) continue;
    const name = typeof entity.name === "string" ? entity.name.toLowerCase() : "unknown";
    const category = entityCategory(name);
    const invisible = isEntityInvisible(ctx.bot, entity);
    const display = DISPLAY_ENTITY_NAMES.has(name) ? readDisplayData(ctx.bot, entity) : null;

    if (category === "marker") continue;

    if (category === "display") {
      if (
        display &&
        display.viewRange > 0 &&
        ctx.eye.distanceTo(position) > display.viewRange * 64
      ) {
        continue;
      }
      if (name === "block_display") {
        if (!invisible) renderBlockDisplay(ctx, entity, position);
        else ctx.result.displayEntities += 1;
      } else if (name === "item_display") {
        if (!invisible) renderItemDisplay(ctx, entity, position);
        else ctx.result.displayEntities += 1;
      } else if (name === "text_display") {
        if (!invisible) renderTextDisplayGeometry(ctx, entity, position);
        else ctx.result.displayEntities += 1;
      }
      ctx.result.rendered += 1;
      continue;
    }

    if (invisible) continue;

    if (PHYSICS_ENTITY_NAMES.has(name)) {
      renderPhysicsEntity(ctx, entity, name, position);
      ctx.result.rendered += 1;
      continue;
    }
    if (category === "vehicle") {
      renderVehicle(ctx, entity, name, position);
      ctx.result.rendered += 1;
      continue;
    }
    if (category === "decoration") {
      renderDecoration(ctx, entity, name, position);
      ctx.result.rendered += 1;
      continue;
    }
    renderRegularEntity(ctx, entity, name, position);
    ctx.result.rendered += 1;
  }
}

export function renderBotEntities(options: BotEntityRenderOptions): EntityRenderResult {
  const botEntityPosition = positionOf(options.bot.entity ?? {}) ?? new Vec3(0, 64, 0);
  const eye = botEntityPosition.offset(0, options.internals.camera.EYE_HEIGHT, 0);
  const timeOfDay = options.internals.light.resolveTime(options.bot, {});
  const lightFactor = options.internals.light.dayFactor(timeOfDay);
  const ctx: RenderContext = {
    bot: options.bot,
    frame: options.frame,
    vp: options.vp,
    assets: options.assets,
    internals: options.internals,
    version: options.version,
    rendererVersion: options.rendererVersion,
    bedrockReady: options.bedrockReady,
    includeSelf: options.includeSelf,
    nametags: options.nametags,
    fov: options.fov,
    now: options.now,
    icons: options.icons,
    eye,
    basis: cameraBasis(options.vp),
    lightFactor,
    heightmap: options.internals.heightmap.getHeightmap(options.bot),
    atlasTexture: {
      data: options.assets.atlasImage.data,
      width: options.assets.atlasImage.width,
      height: options.assets.atlasImage.height,
    },
    result: {
      rendered: 0,
      nametags: 0,
      displayEntities: 0,
      physicsEntities: 0,
      proxies: 0,
      textDisplays: 0,
    },
    textDisplays: [],
  };

  renderEntityGeometry(ctx);
  const painter = new HudPainter(ctx.frame as any, { scale: 1, icons: ctx.icons });
  drawTextDisplays(ctx, painter);
  drawNametags(ctx, painter);
  return ctx.result;
}
