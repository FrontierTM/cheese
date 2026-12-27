import type { Account, ConnectionSettings, VersionCatalog } from "@shared/contracts/models";

/**
 * Keep persisted valid values, fall back to the catalog default for the
 * version, and drop a selection that points at an account that no longer
 * exists. Field order is fixed so fingerprints stay stable.
 */
export function normalizeSettings(
  settings: ConnectionSettings,
  accounts: readonly Account[],
  catalog: VersionCatalog,
): ConnectionSettings {
  let version: string;
  if (catalog.versions.includes(settings.version)) {
    version = settings.version;
  } else if (catalog.versions.includes(catalog.defaultVersion)) {
    version = catalog.defaultVersion;
  } else {
    version = catalog.versions[0] ?? catalog.defaultVersion ?? "";
  }

  const selectedAccountId =
    settings.selectedAccountId &&
    accounts.some((account) => account.id === settings.selectedAccountId)
      ? settings.selectedAccountId
      : null;

  return {
    targetHost: settings.targetHost,
    targetPort: settings.targetPort,
    version,
    listenHost: settings.listenHost,
    listenPort: settings.listenPort,
    spoofHost: settings.spoofHost,
    spoofUuid: settings.spoofUuid,
    forgeFml: settings.forgeFml ?? "",
    selectedAccountId,
  };
}

export function settingsFingerprint(settings: ConnectionSettings): string {
  return JSON.stringify([
    settings.targetHost,
    settings.targetPort,
    settings.version,
    settings.listenHost,
    settings.listenPort,
    settings.spoofHost,
    settings.spoofUuid,
    settings.forgeFml,
    settings.selectedAccountId,
  ]);
}

export const FALLBACK_SETTINGS: ConnectionSettings = {
  targetHost: "",
  targetPort: Number.NaN,
  version: "",
  listenHost: "127.0.0.1",
  listenPort: 25565,
  spoofHost: "",
  spoofUuid: "",
  forgeFml: "",
  selectedAccountId: null,
};
