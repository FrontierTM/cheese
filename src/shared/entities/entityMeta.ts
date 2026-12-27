/**
 * Canonical entity type normalization shared by main-process capture
 * extraction and renderer stats/icons. Minecraft renamed many entity types
 * between 1.7 and modern releases; normalizing legacy spellings lets stats and
 * icons aggregate the same entity across every supported version.
 */

const ENTITY_TYPE_ALIASES: Record<string, string> = {
  activated_tnt: "tnt",
  armorstand: "armor_stand",
  commandblock_minecart: "command_block_minecart",
  dragon_fireball_entity: "dragon_fireball",
  creaking_transient: "creaking",
  ender_crystal: "end_crystal",
  endercrystal: "end_crystal",
  enderdragon: "ender_dragon",
  entity_horse: "horse",
  evocation_fangs: "evoker_fangs",
  evocation_fangs_entity: "evoker_fangs",
  evocation_illager: "evoker",
  eye_of_ender_signal: "eye_of_ender",
  falling_objects: "falling_block",
  falling_sand: "falling_block",
  firecharge: "fireball",
  firework_rocket_entity: "firework_rocket",
  fireworks_rocket: "firework_rocket",
  fireworks_rocket_entity: "firework_rocket",
  fishing_float: "fishing_bobber",
  fishing_hook: "fishing_bobber",
  illusion_illager: "illusioner",
  item_frames: "item_frame",
  item_stack: "item",
  lava_slime: "magma_cube",
  minecart_rideable: "minecart",
  mushroom_cow: "mooshroom",
  ozelot: "ocelot",
  pig_zombie: "zombified_piglin",
  pigman: "zombified_piglin",
  primed_tnt: "tnt",
  silver_fish: "silverfish",
  snow_man: "snow_golem",
  snowman: "snow_golem",
  thrown_egg: "egg",
  thrown_enderpearl: "ender_pearl",
  thrown_exp_bottle: "experience_bottle",
  thrown_potion: "splash_potion",
  villager_golem: "iron_golem",
  vindication_illager: "vindicator",
  wither_boss: "wither",
  xp_bottle: "experience_bottle",
  xp_orb: "experience_orb",
  xporb: "experience_orb",
  zombie_pigman: "zombified_piglin",
};

/** Normalize an entity registry name into a stable snake_case identifier. */
export function canonicalEntityType(raw: string): string {
  let value = raw.trim().replace(/^minecraft:/i, "");
  value = value.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return ENTITY_TYPE_ALIASES[normalized] ?? normalized;
}

const LABEL_OVERRIDES: Record<string, string> = {
  experience_bottle: "Bottle o' Enchanting",
  experience_orb: "Experience Orb",
  firework_rocket: "Firework Rocket",
  fishing_bobber: "Fishing Bobber",
  lightning_bolt: "Lightning Bolt",
  tnt: "TNT",
  evoker_fangs: "Evoker Fangs",
  eye_of_ender: "Eye of Ender",
};

/** Human display name derived from the canonical entity type identifier. */
export function entityDisplayName(type: string): string {
  const canonical = canonicalEntityType(type) || "unknown";
  const override = LABEL_OVERRIDES[canonical];
  if (override) return override;
  return canonical
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const PLAYER_TYPES = new Set(["player"]);
const PROJECTILE_TYPES = new Set([
  "arrow",
  "breeze_wind_charge",
  "dragon_fireball",
  "egg",
  "ender_pearl",
  "experience_bottle",
  "eye_of_ender",
  "fireball",
  "firework_rocket",
  "fishing_bobber",
  "llama_spit",
  "potion",
  "shulker_bullet",
  "small_fireball",
  "snowball",
  "spectral_arrow",
  "splash_potion",
  "tipped_arrow",
  "trident",
  "wind_charge",
  "wither_skull",
]);
const VEHICLE_TYPES = new Set([
  "boat",
  "chest_boat",
  "chest_minecart",
  "command_block_minecart",
  "furnace_minecart",
  "hopper_minecart",
  "minecart",
  "spawner_minecart",
  "tnt_minecart",
]);
const DECORATION_TYPES = new Set(["painting", "item_frame", "glow_item_frame"]);
const WEATHER_TYPES = new Set(["lightning_bolt"]);

/** Coarse category used for stats grouping and icon fallbacks. */
export function entityCategory(type: string): string {
  const canonical = canonicalEntityType(type);
  if (PLAYER_TYPES.has(canonical)) return "Player";
  if (canonical === "experience_orb") return "Orb";
  if (PROJECTILE_TYPES.has(canonical)) return "Projectile";
  if (
    VEHICLE_TYPES.has(canonical) ||
    canonical.endsWith("_boat") ||
    canonical.endsWith("_raft") ||
    canonical.endsWith("_minecart")
  ) {
    return "Vehicle";
  }
  if (DECORATION_TYPES.has(canonical)) return "Decoration";
  if (WEATHER_TYPES.has(canonical)) return "Weather";
  if (canonical === "item" || canonical.endsWith("_item")) return "Item";
  if (
    canonical === "tnt" ||
    canonical === "falling_block" ||
    canonical === "primed_tnt" ||
    canonical.endsWith("_block")
  ) {
    return "Block";
  }
  if (
    canonical === "area_effect_cloud" ||
    canonical === "armor_stand" ||
    canonical === "evoker_fangs" ||
    canonical === "interaction" ||
    canonical === "leash_knot" ||
    canonical === "marker" ||
    canonical === "ominous_item_spawner" ||
    canonical.includes("display")
  ) {
    return "Static";
  }
  if (canonical === "unknown") return "Other";
  return "Mob";
}
