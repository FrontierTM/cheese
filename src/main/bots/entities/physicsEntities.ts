import { Vec3 } from "vec3";
import { billboardQuad, getRadialTexture, MeshBuilder } from "./blockModels";
import {
  colorFromName,
  entityLight,
  fallbackBox,
  itemTexture,
  type RenderContext,
  renderBlockMesh,
  renderColoredBuilder,
  renderOrb,
  renderTextureBillboard,
  shadeColor,
} from "./context";
import { lookDirection, rotateVecY } from "./geometry";
import { metadataValue, readBlockState, readItemStack, readVelocity } from "./metadata";

const ARROW_NAMES = new Set(["arrow", "spectral_arrow", "trident"]);

const PROJECTILE_ITEM_NAMES: Record<string, string> = {
  snowball: "snowball",
  egg: "egg",
  ender_pearl: "ender_pearl",
  experience_bottle: "experience_bottle",
  potion: "potion",
  eye_of_ender: "ender_eye",
  firework_rocket: "firework_rocket",
  wind_charge: "wind_charge",
  ominous_item_spawner: "firework_star",
};

interface OrbSpec {
  size: number;
  core: [number, number, number];
  mid: [number, number, number];
  edge: [number, number, number];
  hardness?: number;
  lift?: number;
  brightness?: number;
}

const ORB_SPECS: Record<string, OrbSpec> = {
  experience_orb: {
    size: 0.3,
    core: [255, 255, 150],
    mid: [180, 255, 60],
    edge: [80, 200, 40],
    hardness: 1.6,
  },
  fireball: {
    size: 0.95,
    core: [255, 230, 120],
    mid: [255, 120, 30],
    edge: [180, 30, 10],
    hardness: 1.2,
  },
  small_fireball: {
    size: 0.42,
    core: [255, 220, 120],
    mid: [255, 110, 30],
    edge: [170, 30, 10],
    hardness: 1.3,
  },
  dragon_fireball: {
    size: 1.15,
    core: [255, 200, 255],
    mid: [220, 40, 240],
    edge: [100, 10, 140],
    hardness: 1.25,
  },
  wither_skull: {
    size: 0.55,
    core: [90, 90, 100],
    mid: [38, 38, 46],
    edge: [12, 12, 16],
    hardness: 1.5,
  },
  shulker_bullet: {
    size: 0.3,
    core: [245, 200, 255],
    mid: [170, 80, 230],
    edge: [70, 20, 130],
    hardness: 1.5,
  },
  llama_spit: {
    size: 0.32,
    core: [245, 240, 210],
    mid: [190, 170, 120],
    edge: [110, 95, 65],
    hardness: 1.6,
  },
  wind_charge: {
    size: 0.52,
    core: [230, 250, 255],
    mid: [120, 190, 250],
    edge: [50, 90, 160],
    hardness: 1.4,
  },
  breeze_wind_charge: {
    size: 0.52,
    core: [210, 190, 255],
    mid: [130, 90, 230],
    edge: [70, 30, 140],
    hardness: 1.4,
  },
  fishing_bobber: {
    size: 0.16,
    core: [255, 255, 255],
    mid: [235, 45, 45],
    edge: [150, 15, 15],
    hardness: 1.3,
  },
  area_effect_cloud: {
    size: 0,
    core: [255, 255, 255],
    mid: [210, 190, 250],
    edge: [150, 130, 230],
    hardness: 0.9,
    lift: 0.25,
    brightness: 1,
  },
};

function entitySpin(entity: Record<string, any>, now: number): number {
  const id = Number(entity.id) || 1;
  return (now / 1000) * 1.6 + id * 1.37;
}

function blockAt(
  position: Vec3,
  point: { x: number; y: number; z: number },
  size: number,
  verticalOffset = 0,
): Vec3 {
  return position.offset(
    (point.x - 0.5) * size,
    point.y * size + verticalOffset,
    (point.z - 0.5) * size,
  );
}

function renderFallingBlock(ctx: RenderContext, entity: Record<string, any>, position: Vec3): void {
  const stateId = entity.objectData ?? metadataValue(ctx.bot, entity, "block_state", 23);
  const fallback = ctx.bot.registry?.blocksByName?.sand?.defaultState;
  const block = readBlockState(ctx.bot, stateId) ??
    (fallback !== undefined ? readBlockState(ctx.bot, fallback) : null) ?? {
      name: "sand",
      stateId: 0,
      properties: {},
    };
  const brightness = entityLight(ctx, entity);
  const size = 0.98;
  const rendered = renderBlockMesh(
    ctx,
    block,
    (point) => blockAt(position, point, size),
    brightness,
  );
  if (!rendered) {
    fallbackBox(ctx, entity, position, brightness, colorFromName(block.name), {
      width: size,
      height: size,
    });
  }
  ctx.result.physicsEntities += 1;
}

function renderTnt(ctx: RenderContext, entity: Record<string, any>, position: Vec3): void {
  const fuse = Math.max(0, Number(metadataValue(ctx.bot, entity, "fuse", 8) ?? 0));
  const metadataBlock = metadataValue(ctx.bot, entity, "block_state", 9);
  const fallbackState = ctx.bot.registry?.blocksByName?.tnt?.defaultState;
  const block = readBlockState(ctx.bot, metadataBlock) ??
    (fallbackState !== undefined ? readBlockState(ctx.bot, fallbackState) : null) ?? {
      name: "tnt",
      stateId: 0,
      properties: {},
    };
  const swell = fuse > 0 ? 1 + Math.min(0.12, ((80 - Math.min(80, fuse)) / 80) * 0.12) : 1;
  const flashing = fuse > 0 && Math.floor(fuse / 5 + ctx.now / 90) % 2 === 0;
  const brightness = entityLight(ctx, entity) * (flashing ? 1.25 : 1);
  const rendered = renderBlockMesh(
    ctx,
    block,
    (point) => blockAt(position, point, swell, 0.5),
    brightness,
  );
  if (!rendered) {
    fallbackBox(ctx, entity, position, brightness, [0.85, 0.2, 0.16], {
      width: 0.98 * swell,
      height: 0.98 * swell,
    });
  }
  ctx.result.physicsEntities += 1;
}

function renderArrow(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
  name: string,
): void {
  const velocity = readVelocity(entity);
  const speed = velocity?.norm() ?? 0;
  const axis =
    (speed > 0.025 && velocity ? velocity.unit() : null) ??
    lookDirection(Number(entity.yaw) || 0, Number(entity.pitch) || 0).unit();
  const toEye = ctx.eye.minus(position);
  const viewDir = toEye.norm() > 1e-6 ? toEye.unit() : new Vec3(0, 0, 1);
  let right = axis.cross(viewDir);
  if (right.norm() > 1e-6) {
    right = right.unit();
  } else {
    const projected = ctx.basis.right.minus(axis.scaled(ctx.basis.right.dot(axis)));
    right = projected.norm() > 1e-6 ? projected.unit() : ctx.basis.right.clone();
  }
  const brightness = Math.max(0.75, entityLight(ctx, entity));
  const at = (offset: number): Vec3 =>
    position.offset(axis.x * offset, axis.y * offset, axis.z * offset);
  const builder = new MeshBuilder();
  if (name === "trident") {
    const shaft = shadeColor([0.36, 0.62, 0.63], brightness);
    const head = shadeColor([0.55, 0.86, 0.86], brightness);
    builder.ribbon(at(-0.42), at(0.3), right, 0.055, shaft);
    builder.ribbon(at(0.28), at(0.48), right, 0.16, head);
    const perp = axis.cross(right).unit();
    for (const sign of [-1, 1]) {
      const offset = perp.scaled(sign * 0.07);
      builder.ribbon(at(0.2).plus(offset), at(0.42).plus(offset), right, 0.045, head);
    }
  } else {
    const spectral = name === "spectral_arrow";
    const shaft = shadeColor(spectral ? [0.95, 0.78, 0.25] : [0.46, 0.33, 0.2], brightness);
    const head = shadeColor(spectral ? [1, 0.92, 0.55] : [0.72, 0.74, 0.78], brightness);
    const fletch = shadeColor(spectral ? [1, 0.86, 0.36] : [0.9, 0.9, 0.86], brightness);
    builder.ribbon(at(-0.22), at(0.24), right, 0.045, shaft);
    builder.ribbon(at(0.2), at(0.38), right, 0.11, head);
    builder.ribbon(at(-0.38), at(-0.2), right, 0.11, fletch);
  }
  renderColoredBuilder(ctx, builder, brightness);
  ctx.result.physicsEntities += 1;
}

function renderEvokerFangs(ctx: RenderContext, entity: Record<string, any>, position: Vec3): void {
  const brightness = entityLight(ctx, entity);
  const color = shadeColor([0.82, 0.78, 0.62], brightness);
  const builder = new MeshBuilder();
  const yaw = Number(entity.yaw) || 0;
  const width = 0.38;
  const height = 0.72;
  builder.box(
    position.offset(0, height * 0.35, 0),
    { x: width, y: height * 0.7, z: width },
    color,
    yaw,
  );
  builder.box(
    position.offset(0, height * 0.82, 0),
    { x: width * 0.5, y: height * 0.36, z: width * 0.5 },
    color,
    yaw,
  );
  renderColoredBuilder(ctx, builder, brightness);
  ctx.result.physicsEntities += 1;
}

function renderLightningBolt(ctx: RenderContext, position: Vec3): void {
  const builder = new MeshBuilder();
  let previous = position.clone();
  const steps = 7;
  for (let step = 1; step <= steps; step += 1) {
    const next = position.offset(
      Math.sin(step * 2.7 + ctx.now / 700) * 0.35 * (step < steps ? 1 : 0.3),
      step * 1.05,
      Math.cos(step * 1.9 + ctx.now / 600) * 0.3 * (step < steps ? 1 : 0.3),
    );
    builder.ribbon(previous, next, ctx.basis.right, 0.16 - step * 0.012, [0.86, 0.95, 1]);
    previous = next;
  }
  renderColoredBuilder(ctx, builder, 1);
  ctx.result.physicsEntities += 1;
}

function renderItemEntity(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
  item: { name: string; count: number } | null,
): void {
  const brightness = entityLight(ctx, entity);
  if (!item) {
    fallbackBox(ctx, entity, position, brightness, [0.78, 0.78, 0.84], {
      width: 0.25,
      height: 0.25,
    });
    ctx.result.physicsEntities += 1;
    return;
  }
  const id = Number(entity.id) || 1;
  const bob = Math.sin(ctx.now / 320 + id * 1.7) * 0.06;
  const center = position.offset(0, 0.18 + bob, 0);
  const block = ctx.bot.registry?.blocksByName?.[item.name];
  if (block) {
    const state = readBlockState(ctx.bot, block.defaultState);
    if (state) {
      const spin = entitySpin(entity, ctx.now);
      const size = 0.26;
      const rendered = renderBlockMesh(
        ctx,
        state,
        (point) => {
          const local = new Vec3(
            (point.x - 0.5) * size,
            (point.y - 0.5) * size,
            (point.z - 0.5) * size,
          );
          return center.plus(rotateVecY(local, spin));
        },
        brightness,
      );
      if (rendered) {
        ctx.result.physicsEntities += 1;
        return;
      }
    }
  }
  const texture = itemTexture(ctx, item.name);
  if (texture) {
    renderTextureBillboard(ctx, center, 0.36, 0.36, texture, brightness);
  } else {
    const builder = new MeshBuilder();
    billboardQuad(
      builder,
      center,
      ctx.basis.right,
      ctx.basis.up,
      0.3,
      0.3,
      colorFromName(item.name),
    );
    renderColoredBuilder(ctx, builder, brightness);
  }
  ctx.result.physicsEntities += 1;
}

function renderOrbEntity(
  ctx: RenderContext,
  entity: Record<string, any>,
  position: Vec3,
  name: string,
): boolean {
  if (name === "end_crystal") {
    renderOrb(
      ctx,
      position.offset(0, 1, 0),
      1.2,
      getRadialTexture("end-crystal", [255, 245, 255], [245, 110, 225], [140, 40, 160], {
        hardness: 1.4,
      }),
      1,
    );
    const builder = new MeshBuilder();
    builder.box(position.offset(0, 0.16, 0), { x: 0.85, y: 0.28, z: 0.85 }, [0.16, 0.14, 0.2]);
    renderColoredBuilder(ctx, builder, 1);
    ctx.result.physicsEntities += 1;
    return true;
  }
  const spec = ORB_SPECS[name];
  if (!spec) return false;
  const id = Number(entity.id) || 1;
  const bob = name === "area_effect_cloud" ? 0 : Math.sin(ctx.now / 300 + id * 1.3) * 0.06;
  const center = position.offset(0, (spec.lift ?? 0.22) + bob, 0);
  const size =
    name === "area_effect_cloud"
      ? Math.max(0.5, Number(metadataValue(ctx.bot, entity, "radius", 8) ?? 3)) * 2
      : spec.size;
  const brightness = spec.brightness ?? Math.max(0.8, entityLight(ctx, entity));
  renderOrb(
    ctx,
    center,
    size,
    getRadialTexture(name, spec.core, spec.mid, spec.edge, { hardness: spec.hardness ?? 1.4 }),
    brightness,
  );
  ctx.result.physicsEntities += 1;
  return true;
}

export function renderPhysicsEntity(
  ctx: RenderContext,
  entity: Record<string, any>,
  name: string,
  position: Vec3,
): void {
  if (name === "falling_block") {
    renderFallingBlock(ctx, entity, position);
    return;
  }
  if (name === "tnt") {
    renderTnt(ctx, entity, position);
    return;
  }
  if (ARROW_NAMES.has(name)) {
    renderArrow(ctx, entity, position, name);
    return;
  }
  if (name === "evoker_fangs") {
    renderEvokerFangs(ctx, entity, position);
    return;
  }
  if (name === "lightning_bolt") {
    renderLightningBolt(ctx, position);
    return;
  }
  if (name === "item") {
    renderItemEntity(
      ctx,
      entity,
      position,
      readItemStack(ctx.bot, metadataValue(ctx.bot, entity, "item", 8)),
    );
    return;
  }
  if (renderOrbEntity(ctx, entity, position, name)) return;

  const itemName = PROJECTILE_ITEM_NAMES[name];
  if (itemName) {
    const item =
      name === "ominous_item_spawner"
        ? (readItemStack(ctx.bot, metadataValue(ctx.bot, entity, "item", 8)) ?? {
            name: itemName,
            count: 1,
          })
        : { name: itemName, count: 1 };
    const texture = itemTexture(ctx, item.name);
    const center = position.offset(
      0,
      0.22 + Math.sin(ctx.now / 280 + (Number(entity.id) || 1)) * 0.05,
      0,
    );
    const brightness = entityLight(ctx, entity);
    if (texture) {
      renderTextureBillboard(ctx, center, 0.36, 0.36, texture, brightness);
    } else {
      renderOrb(
        ctx,
        center,
        0.3,
        getRadialTexture("fallback-projectile", [255, 255, 255], [200, 200, 220], [120, 120, 150]),
        Math.max(0.8, brightness),
      );
    }
    ctx.result.physicsEntities += 1;
    return;
  }

  // Any future physics/projectile entity type still gets a visible proxy.
  fallbackBox(ctx, entity, position, entityLight(ctx, entity));
  ctx.result.physicsEntities += 1;
}
