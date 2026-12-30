/**
 * Local corrections for known upstream minecraft-data protocol mistakes.
 *
 * Minecraft 1.21.6+ declares the `custom_click_action` payload as
 * `option(anonymousNbt)`, which node-minecraft-protocol encodes as a presence
 * boolean followed by NBT. The wire format is a bare anonymous NBT tag where
 * TAG_End (0) means no payload, so the field must use `anonOptionalNbt`.
 */
const CUSTOM_CLICK_ACTION_TYPE = "packet_common_custom_click_action";

export function applyProtocolDataFixes<T>(protocol: T): T {
  if (!protocol || typeof protocol !== "object") return protocol;
  const types = (protocol as { types?: unknown }).types;
  if (!types || typeof types !== "object") return protocol;
  const definition = (types as Record<string, unknown>)[CUSTOM_CLICK_ACTION_TYPE];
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
    if (
      Array.isArray(field.type) &&
      field.type[0] === "option" &&
      field.type[1] === "anonymousNbt"
    ) {
      field.type = "anonOptionalNbt";
    }
  }
  return protocol;
}
