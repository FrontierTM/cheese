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

export function applyProtocolDataFixes<T>(protocol: T): T {
  if (!protocol || typeof protocol !== "object") return protocol;
  const types = (protocol as { types?: unknown }).types;
  if (!types || typeof types !== "object") return protocol;
  const typeMap = types as Record<string, unknown>;
  const definition = typeMap[CUSTOM_CLICK_ACTION_TYPE];
  if (
    !Array.isArray(definition) ||
    definition[0] !== "container" ||
    !Array.isArray(definition[1])
  ) {
    return protocol;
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
      typeMap[LENGTH_PREFIXED_NBT_TYPE] = "native";
    }
  }
  return protocol;
}
