import { Vec3 } from "vec3";
import { billboardQuad, MeshBuilder, WHITE_TEXTURE } from "./blockModels";
import {
  colorFromName,
  displayBrightness,
  itemTexture,
  positionOf,
  type RenderContext,
  renderBlockMesh,
  renderColoredBuilder,
  renderMeshSafe,
  renderTextureBillboard,
} from "./context";
import { clamp, rotateVecY, transformDisplayPoint } from "./geometry";
import {
  type EntityDisplayData,
  metadataValue,
  readBlockState,
  readDisplayData,
  readItemStack,
  readTextDisplayData,
} from "./metadata";

export function displayYaw(
  ctx: RenderContext,
  entity: Record<string, any>,
  display: EntityDisplayData,
): number {
  const entityYaw = Number(entity.yaw) || 0;
  if (display.billboard === 0) {
    // Mineflayer yaw 0 faces north while a block model's local +Z faces south.
    return entityYaw - Math.PI;
  }
  // Vertical/center billboards pivot the model's +Z axis toward the camera.
  const view = ctx.eye.minus(positionOf(entity) ?? new Vec3(0, 0, 0));
  return Math.atan2(view.x, view.z);
}

export function renderBlockDisplay(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
): void {
  const display = readDisplayData(ctx.bot, entity);
  const block = readBlockState(ctx.bot, metadataValue(ctx.bot, entity, "block_state", 23));
  ctx.result.displayEntities += 1;
  if (!block) return;
  const yaw = displayYaw(ctx, entity, display);
  const brightness = displayBrightness(ctx, entity, display);
  const rendered = renderBlockMesh(
    ctx,
    block,
    (point) => transformDisplayPoint(point, display, yaw, position),
    brightness,
  );
  if (rendered) return;
  const center = transformDisplayPoint({ x: 0.5, y: 0.5, z: 0.5 }, display, yaw, position);
  const scaleX = Math.abs(display.scale.x) || 1;
  const scaleY = Math.abs(display.scale.y) || 1;
  const scaleZ = Math.abs(display.scale.z) || 1;
  const builder = new MeshBuilder();
  builder.box(
    center,
    {
      x: clamp(scaleX, 0.05, 8),
      y: clamp(scaleY, 0.05, 8),
      z: clamp(scaleZ, 0.05, 8),
    },
    colorFromName(block.name),
    0,
  );
  renderColoredBuilder(ctx, builder, brightness);
}

export function renderItemDisplay(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
): void {
  const display = readDisplayData(ctx.bot, entity);
  const item = readItemStack(ctx.bot, metadataValue(ctx.bot, entity, "item_stack", 23));
  ctx.result.displayEntities += 1;
  if (!item) return;
  const yaw = displayYaw(ctx, entity, display);
  const brightness = displayBrightness(ctx, entity, display);
  const block = ctx.bot.registry?.blocksByName?.[item.name];

  if (block) {
    const state = readBlockState(ctx.bot, block.defaultState);
    if (state) {
      const rendered = renderBlockMesh(
        ctx,
        state,
        (point) =>
          transformDisplayPoint(
            { x: point.x - 0.5, y: point.y - 0.5, z: point.z - 0.5 },
            display,
            yaw,
            position,
          ),
        brightness,
      );
      if (rendered) return;
    }
  }

  const texture = itemTexture(ctx, item.name);
  const center = transformDisplayPoint({ x: 0, y: 0, z: 0 }, display, yaw, position);
  const scale = Math.max(
    0.05,
    (Math.abs(display.scale.x) + Math.abs(display.scale.y) + Math.abs(display.scale.z)) / 3,
  );
  const size = clamp(0.9 * scale, 0.05, 16);
  if (texture) {
    if (display.billboard === 0) {
      const right = rotateVecY({ x: 1, y: 0, z: 0 }, yaw);
      const up = { x: 0, y: 1, z: 0 };
      renderTextureBillboard(ctx, center, size, size, texture, brightness, right, up);
    } else {
      renderTextureBillboard(ctx, center, size, size, texture, brightness);
    }
    return;
  }
  const builder = new MeshBuilder();
  const right = display.billboard === 0 ? rotateVecY({ x: 1, y: 0, z: 0 }, yaw) : ctx.basis.right;
  const up = display.billboard === 0 ? { x: 0, y: 1, z: 0 } : ctx.basis.up;
  billboardQuad(builder, center, right, up, size, size);
  renderMeshSafe(ctx, builder.build(), WHITE_TEXTURE, brightness);
}

export function renderTextDisplayGeometry(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
): void {
  const display = readDisplayData(ctx.bot, entity);
  const data = readTextDisplayData(ctx.bot, entity);
  ctx.result.displayEntities += 1;
  if (!data) return;
  const distance = ctx.eye.distanceTo(position);
  ctx.textDisplays.push({ entity, data, display, position, distance });
}
