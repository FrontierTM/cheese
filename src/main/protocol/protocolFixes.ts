/**
 * Local corrections for known upstream minecraft-data protocol mistakes.
 *
 * Minecraft 1.21.6+ declares the `custom_click_action` payload as
 * `option(anonymousNbt)`, which node-minecraft-protocol encodes as a presence
 * boolean followed by bare NBT. The vanilla wire format is a VarInt
 * length-prefixed optional anonymous NBT tag (encoded by `optionalTagCodec`
 * wrapped in `lengthPrefixed(65536)`): a VarInt payload size followed by the
 * NBT bytes, with a lone TAG_End (0x00) payload when no value is present.
 *
 * We define a dedicated `anonLengthPrefixedNbt` native type for that format.
 */
const CUSTOM_CLICK_ACTION_TYPE = "packet_common_custom_click_action";
const LENGTH_PREFIXED_NBT_TYPE = "anonLengthPrefixedNbt";

/**
 * 1.21.11 sends an entity-type registry id before each bee's NBT in the
 * `minecraft:bees` item component:
 *   Prefixed Array<{ entityType: VarInt, nbtData: NBT, ticksInHive: VarInt,
 *                    minTicksInHive: VarInt }>
 * minecraft-data 3.120.0 omits the leading `entityType` field.
 */
const BEES_ENTITY_TYPE_VERSIONS = new Set(["1.21.11"]);

function fixCustomClickAction(protocol: Record<string, unknown>): void {
  const definition = protocol[CUSTOM_CLICK_ACTION_TYPE];
  if (
    !Array.isArray(definition) ||
    definition[0] !== "container" ||
    !Array.isArray(definition[1])
  ) {
    return;
  }
  for (const entry of definition[1]) {
    if (!entry || typeof entry !== "object") continue;
    const field = entry as { name?: unknown; type?: unknown };
    if (field.name !== "nbt") continue;
    if (field.type === LENGTH_PREFIXED_NBT_TYPE) continue;
    if (
      (Array.isArray(field.type) &&
        field.type[0] === "option" &&
        field.type[1] === "anonymousNbt") ||
      field.type === "anonOptionalNbt" ||
      field.type === "anonymousNbt"
    ) {
      field.type = LENGTH_PREFIXED_NBT_TYPE;
      protocol[LENGTH_PREFIXED_NBT_TYPE] = "native";
    }
  }
}

function fixBeesEntityType(protocol: Record<string, unknown>): void {
  const slotComponent = protocol.SlotComponent;
  if (!Array.isArray(slotComponent) || slotComponent[0] !== "container") return;
  const componentFields = slotComponent[1];
  if (!Array.isArray(componentFields)) return;
  const dataField = componentFields.find(
    (entry) => entry && typeof entry === "object" && (entry as { name?: unknown }).name === "data",
  ) as { type?: unknown } | undefined;
  const switchType = dataField?.type;
  if (!Array.isArray(switchType) || switchType[0] !== "switch") return;
  const switchBody = switchType[1];
  if (!switchBody || typeof switchBody !== "object") return;
  const fields = (switchBody as { fields?: unknown }).fields;
  if (!fields || typeof fields !== "object") return;
  const bees = (fields as Record<string, unknown>).bees;
  if (!Array.isArray(bees) || bees[0] !== "container" || !Array.isArray(bees[1])) return;
  const countField = bees[1][0] as { type?: unknown } | undefined;
  const arrayType = countField?.type;
  if (!Array.isArray(arrayType) || arrayType[0] !== "array") return;
  const arrayBody = arrayType[1] as { type?: unknown } | undefined;
  const entryType = arrayBody?.type;
  if (!Array.isArray(entryType) || entryType[0] !== "container" || !Array.isArray(entryType[1])) {
    return;
  }
  if ((entryType[1][0] as { name?: unknown } | undefined)?.name === "entityType") return;
  entryType[1].unshift({ name: "entityType", type: "varint" });
}

export function applyProtocolDataFixes<T>(protocol: T, version?: string): T {
  if (!protocol || typeof protocol !== "object") return protocol;
  const types = (protocol as { types?: unknown }).types;
  if (!types || typeof types !== "object") return protocol;
  const typeMap = types as Record<string, unknown>;
  fixCustomClickAction(typeMap);
  if (version && BEES_ENTITY_TYPE_VERSIONS.has(version)) fixBeesEntityType(typeMap);
  return protocol;
}
