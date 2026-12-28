import { Vec3 } from "vec3";
import { billboardQuad, MeshBuilder } from "./blockModels";
import {
  colorFromName,
  entityLight,
  fallbackBox,
  itemTexture,
  type RenderContext,
  renderBlockMesh,
  renderColoredBuilder,
  renderModeledEntity,
  renderTextureBillboard,
  shadeColor,
} from "./context";
import { clamp, rotateVecY, type Vec3Like } from "./geometry";
import { metadataValue, readBlockState, readItemStack } from "./metadata";

const BOAT_PREFIXES = [
  "oak",
  "spruce",
  "birch",
  "jungle",
  "acacia",
  "dark_oak",
  "mangrove",
  "cherry",
  "bamboo",
  "pale_oak",
];
const BOAT_COLORS: Record<string, [number, number, number]> = {
  oak: [0.64, 0.5, 0.3],
  spruce: [0.43, 0.31, 0.17],
  birch: [0.78, 0.7, 0.53],
  jungle: [0.55, 0.43, 0.26],
  acacia: [0.68, 0.41, 0.25],
  dark_oak: [0.3, 0.2, 0.11],
  mangrove: [0.49, 0.25, 0.22],
  cherry: [0.78, 0.55, 0.58],
  bamboo: [0.56, 0.68, 0.3],
  pale_oak: [0.7, 0.68, 0.62],
};

function localOffsetBox(
  builder: MeshBuilder,
  origin: Vec3,
  yaw: number,
  offset: Vec3Like,
  size: Vec3Like,
  color: [number, number, number],
): void {
  builder.box(origin.plus(rotateVecY(offset, yaw)), size, color, yaw);
}

function renderBoat(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  const prefix = BOAT_PREFIXES.find((entry) => name.startsWith(entry)) ?? "oak";
  const base = BOAT_COLORS[prefix] ?? BOAT_COLORS.oak!;
  const brightness = entityLight(ctx, entity);
  const yaw = Number(entity.yaw) || 0;
  const color = shadeColor(base, 1);
  const dark = shadeColor(base, 0.72);
  const light = shadeColor(base, 1.2);
  const builder = new MeshBuilder();
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.2, z: 0 },
    { x: 1.05, y: 0.16, z: 1.65 },
    dark,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: -0.55, y: 0.38, z: 0 },
    { x: 0.14, y: 0.34, z: 1.7 },
    color,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0.55, y: 0.38, z: 0 },
    { x: 0.14, y: 0.34, z: 1.7 },
    color,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.38, z: -0.8 },
    { x: 1.05, y: 0.34, z: 0.14 },
    color,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.58, z: 0.86 },
    { x: 1.05, y: 0.2, z: 0.14 },
    light,
  );
  if (name.includes("chest_boat")) {
    localOffsetBox(
      builder,
      position,
      yaw,
      { x: 0, y: 0.62, z: 0 },
      { x: 0.58, y: 0.45, z: 0.62 },
      [0.62, 0.43, 0.22],
    );
    localOffsetBox(
      builder,
      position,
      yaw,
      { x: 0, y: 0.72, z: -0.33 },
      { x: 0.16, y: 0.16, z: 0.06 },
      [0.85, 0.72, 0.25],
    );
  }
  renderColoredBuilder(ctx, builder, brightness);
}

function renderMinecartShape(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  const brightness = entityLight(ctx, entity);
  const yaw = Number(entity.yaw) || 0;
  const builder = new MeshBuilder();
  const metal: [number, number, number] = [0.52, 0.55, 0.58];
  const darkMetal: [number, number, number] = [0.28, 0.3, 0.32];
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.2, z: 0 },
    { x: 0.95, y: 0.14, z: 0.95 },
    darkMetal,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: -0.42, y: 0.42, z: 0 },
    { x: 0.12, y: 0.4, z: 0.95 },
    metal,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0.42, y: 0.42, z: 0 },
    { x: 0.12, y: 0.4, z: 0.95 },
    metal,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.42, z: -0.42 },
    { x: 0.95, y: 0.4, z: 0.12 },
    metal,
  );
  localOffsetBox(
    builder,
    position,
    yaw,
    { x: 0, y: 0.42, z: 0.42 },
    { x: 0.95, y: 0.4, z: 0.12 },
    metal,
  );
  if (name === "furnace_minecart") {
    const furnace = readBlockState(ctx.bot, ctx.bot.registry?.blocksByName?.furnace?.defaultState);
    const rendered =
      furnace !== undefined &&
      furnace !== null &&
      renderBlockMesh(
        ctx,
        furnace,
        (point) =>
          position.offset((point.x - 0.5) * 0.72, 0.3 + point.y * 0.72, (point.z - 0.5) * 0.72),
        brightness,
      );
    if (!rendered) {
      localOffsetBox(
        builder,
        position,
        yaw,
        { x: 0, y: 0.68, z: 0 },
        { x: 0.7, y: 0.7, z: 0.7 },
        [0.5, 0.5, 0.52],
      );
    }
  } else if (name === "spawner_minecart") {
    localOffsetBox(
      builder,
      position,
      yaw,
      { x: 0, y: 0.68, z: 0 },
      { x: 0.7, y: 0.7, z: 0.7 },
      [0.16, 0.22, 0.3],
    );
    localOffsetBox(
      builder,
      position,
      yaw,
      { x: 0, y: 0.68, z: 0 },
      { x: 0.52, y: 0.52, z: 0.52 },
      [0.08, 0.1, 0.14],
    );
  }
  renderColoredBuilder(ctx, builder, brightness);
}

export function renderVehicle(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  if (name.includes("boat") || name.includes("raft")) {
    renderBoat(ctx, entity, name, position);
    return;
  }
  if (name.includes("minecart")) {
    const customOnly = name === "furnace_minecart" || name === "spawner_minecart";
    if (!customOnly && renderModeledEntity(ctx, entity, name)) return;
    renderMinecartShape(ctx, entity, name, position);
    return;
  }
  fallbackBox(ctx, entity, position, entityLight(ctx, entity));
}

function renderPaintedPanel(
  ctx: RenderContext,
  center: Vec3,
  width: number,
  height: number,
  border: [number, number, number],
  fill: [number, number, number],
  right = ctx.basis.right,
  up = ctx.basis.up,
): void {
  const builder = new MeshBuilder();
  billboardQuad(builder, center, right, up, width, height, border);
  const cross = right.cross(up);
  const forward = cross.norm() > 1e-6 ? cross.unit() : new Vec3(0, 0, 1);
  billboardQuad(
    builder,
    center.plus(forward.scaled(0.01)),
    right,
    up,
    width * 0.82,
    height * 0.82,
    fill,
  );
  renderColoredBuilder(ctx, builder, 1);
}

export function renderDecoration(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  if (name === "item_frame" || name === "glow_item_frame") {
    const glow = name === "glow_item_frame";
    const center = position.offset(0, 0.5, 0);
    renderPaintedPanel(
      ctx,
      center,
      1,
      1,
      glow ? [0.85, 0.72, 0.4] : [0.45, 0.3, 0.16],
      [0.2, 0.15, 0.1],
    );
    const item = readItemStack(ctx.bot, metadataValue(ctx.bot, entity, "item", 8));
    if (item) {
      const texture = itemTexture(ctx, item.name);
      const toEye = ctx.eye.minus(center);
      const forward = toEye.norm() > 1e-6 ? toEye.unit() : new Vec3(0, 0, 1);
      const itemCenter = center.plus(forward.scaled(0.03));
      if (texture) {
        renderTextureBillboard(ctx, itemCenter, 0.62, 0.62, texture, glow ? 1.15 : 0.95);
      }
    }
    return;
  }
  if (name === "painting") {
    const variant = metadataValue(ctx.bot, entity, "painting_variant", 8) as
      | { width?: number; height?: number; assetId?: string }
      | undefined;
    const width = clamp(Number(variant?.width) || 1, 0.5, 4);
    const height = clamp(Number(variant?.height) || 1, 0.5, 4);
    const asset = typeof variant?.assetId === "string" ? variant.assetId : "painting";
    const fill = colorFromName(asset).map((channel) => channel * 0.78) as [number, number, number];
    const center = position.offset(0, height / 2, 0);
    renderPaintedPanel(ctx, center, width, height, [0.36, 0.24, 0.12], fill);
    return;
  }
  if (name === "leash_knot") {
    const builder = new MeshBuilder();
    builder.box(position.offset(0, 0.12, 0), { x: 0.16, y: 0.22, z: 0.16 }, [0.5, 0.36, 0.2]);
    renderColoredBuilder(ctx, builder, entityLight(ctx, entity));
    return;
  }
  fallbackBox(ctx, entity, position, entityLight(ctx, entity));
}
