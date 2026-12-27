import type { ConnectionSettings } from "@shared/contracts/models";
import { isRecord } from "@shared/validation/guards";

/** Validate the persisted/RPC connection-settings shape without normalization. */
export function readSettingsShape(value: unknown): ConnectionSettings | null {
  if (!isRecord(value)) return null;
  const keys = [
    "targetHost",
    "targetPort",
    "version",
    "listenHost",
    "listenPort",
    "spoofHost",
    "spoofUuid",
    "forgeFml",
    "selectedAccountId",
  ] as const;
  if (keys.some((key) => !(key in value))) return null;
  if (
    typeof value.targetHost !== "string" ||
    typeof value.targetPort !== "number" ||
    typeof value.version !== "string" ||
    typeof value.listenHost !== "string" ||
    typeof value.listenPort !== "number" ||
    typeof value.spoofHost !== "string" ||
    typeof value.spoofUuid !== "string" ||
    typeof value.forgeFml !== "string" ||
    (typeof value.selectedAccountId !== "string" && value.selectedAccountId !== null)
  ) {
    return null;
  }

  return {
    targetHost: value.targetHost,
    targetPort: value.targetPort,
    version: value.version,
    listenHost: value.listenHost,
    listenPort: value.listenPort,
    spoofHost: value.spoofHost,
    spoofUuid: value.spoofUuid,
    forgeFml: value.forgeFml,
    selectedAccountId: value.selectedAccountId,
  };
}
