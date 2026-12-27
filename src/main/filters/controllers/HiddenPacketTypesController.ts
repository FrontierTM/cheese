import type {
  ActionResult,
  FilterConfigSnapshot,
  FilterProfile,
  HiddenPacketType,
  HiddenPacketTypes,
  PacketTypeInfo,
} from "@shared/contracts/models";
import {
  hiddenEntriesForPreset,
  isHiddenPresetId,
  MAX_HIDDEN_PACKET_TYPES_PER_VERSION,
  readHiddenPacketTypeList,
} from "@shared/filters/hiddenPackets";
import { fail, ok } from "@/main/actionResult";
import {
  type ConfigWriteFailure,
  type FilterConfigPatch,
  HIDDEN_SAVE_FAILURE,
} from "@/main/filters/filterServiceTypes";
import { isSupportedVersion } from "@/main/protocol/catalog";
import { listPacketTypes } from "@/main/protocol/packetTypes";

export interface HiddenPacketTypesControllerOptions {
  getHiddenPacketTypes: () => HiddenPacketTypes;
  commit: (
    patch: FilterConfigPatch,
    failure: ConfigWriteFailure,
  ) => ActionResult<FilterConfigSnapshot>;
}

/** Per-version view-only hidden packet type CRUD and presets. */
export class HiddenPacketTypesController {
  constructor(private readonly options: HiddenPacketTypesControllerOptions) {}

  private commitHiddenPacketTypes(
    version: string,
    entries: readonly HiddenPacketType[],
    failure: ConfigWriteFailure = HIDDEN_SAVE_FAILURE,
  ): ActionResult<{
    hiddenPacketTypes: HiddenPacketTypes;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    const next = { ...this.options.getHiddenPacketTypes() };
    if (entries.length === 0) {
      delete next[version];
    } else {
      next[version] = entries.map((entry) => ({ ...entry }));
    }
    const committed = this.options.commit({ hiddenPacketTypes: next }, failure);
    if (!committed.ok) return committed;
    return ok({
      hiddenPacketTypes: committed.data.hiddenPacketTypes,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }

  getPacketTypes(version: unknown): ActionResult<{ version: string; types: PacketTypeInfo[] }> {
    if (typeof version !== "string" || !isSupportedVersion(version)) {
      return fail(
        "invalid_version",
        "Unknown Minecraft version",
        "That Java version is not in Cheese's supported version catalog.",
      );
    }
    return ok({ version, types: listPacketTypes(version) });
  }

  setHiddenPacketTypes(
    version: unknown,
    entries: unknown,
  ): ActionResult<{
    hiddenPacketTypes: HiddenPacketTypes;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof version !== "string" || !isSupportedVersion(version)) {
      return fail(
        "invalid_version",
        "Unknown Minecraft version",
        "That Java version is not in Cheese's supported version catalog.",
      );
    }
    if (Array.isArray(entries) && entries.length > MAX_HIDDEN_PACKET_TYPES_PER_VERSION) {
      return fail(
        "invalid_hidden_packets",
        "Too many hidden packet types",
        `A version can hide at most ${MAX_HIDDEN_PACKET_TYPES_PER_VERSION} packet types.`,
      );
    }
    const normalized = readHiddenPacketTypeList(entries);
    if (!normalized) {
      return fail(
        "invalid_hidden_packets",
        "Invalid hidden packet list",
        "Hidden packet types must contain a packet name, state, direction, and optional packet id.",
      );
    }
    return this.commitHiddenPacketTypes(version, normalized);
  }

  applyHiddenPreset(
    version: unknown,
    preset: unknown,
  ): ActionResult<{
    hiddenPacketTypes: HiddenPacketTypes;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    if (typeof version !== "string" || !isSupportedVersion(version)) {
      return fail(
        "invalid_version",
        "Unknown Minecraft version",
        "That Java version is not in Cheese's supported version catalog.",
      );
    }
    if (!isHiddenPresetId(preset)) {
      return fail(
        "invalid_hidden_preset",
        "Unknown hidden packet preset",
        "Choose Defaults, Movement noise, Player movement, or Hide all.",
      );
    }
    const entries = hiddenEntriesForPreset(listPacketTypes(version), preset);
    return this.commitHiddenPacketTypes(version, entries);
  }

  clearHiddenPacketTypes(versions?: unknown): ActionResult<{
    hiddenPacketTypes: HiddenPacketTypes;
    profiles: FilterProfile[];
    activeProfileId: string | null;
  }> {
    let next: HiddenPacketTypes;
    if (versions === undefined) {
      next = {};
    } else {
      if (!Array.isArray(versions)) {
        return fail(
          "invalid_hidden_packets",
          "Invalid hidden packet list",
          "Versions to clear must be a list of version labels.",
        );
      }
      next = { ...this.options.getHiddenPacketTypes() };
      for (const version of versions) {
        if (typeof version !== "string" || !isSupportedVersion(version)) {
          return fail(
            "invalid_version",
            "Unknown Minecraft version",
            "One of the versions to clear is not in Cheese's supported version catalog.",
          );
        }
        delete next[version];
      }
    }
    const committed = this.options.commit(
      { hiddenPacketTypes: next },
      {
        code: "hidden_save_failed",
        title: "Could not clear hidden packet types",
        message: "Cheese could not write your hidden packet list to app data.",
        hint: "Check that the app data folder is writable, then try again.",
      },
    );
    if (!committed.ok) return committed;
    return ok({
      hiddenPacketTypes: committed.data.hiddenPacketTypes,
      profiles: committed.data.profiles,
      activeProfileId: committed.data.activeProfileId,
    });
  }
}
