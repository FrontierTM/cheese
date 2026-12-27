import type { ConnectionSettings } from "@shared/contracts/models";
import { describeForgeFmlSuffix } from "@shared/protocol/forge";
import { formatEndpoint, shortUuid } from "@/renderer/lib/text/format";

export type SettingsField = keyof ConnectionSettings;

export const INPUT_IDS: Record<SettingsField, string> = {
  targetHost: "connection-targetHost",
  targetPort: "connection-targetPort",
  version: "connection-version",
  listenHost: "connection-listenHost",
  listenPort: "connection-listenPort",
  spoofHost: "connection-spoofHost",
  spoofUuid: "connection-spoofUuid",
  forgeFml: "connection-forgeFml",
  selectedAccountId: "connection-selectedAccountId-error",
};

/** Fields that can receive focus, in visual order. */
export const FOCUS_ORDER: readonly SettingsField[] = [
  "targetHost",
  "targetPort",
  "version",
  "listenHost",
  "listenPort",
  "spoofHost",
  "spoofUuid",
  "forgeFml",
];

export const VERSION_HINT = "Matched against the client handshake when a session starts.";
export const TARGET_HINT =
  "Hostname, IP or host:port. Without a port, Cheese tries DNS SRV and falls back to the Port field.";
export const FORGE_FML_HINT =
  "Overrides or adds a Forge marker on the upstream handshake. Client Forge markers and 26.4+ connection properties are preserved automatically; leave empty unless you need to override them.";

export function listenSummary(settings: ConnectionSettings): string {
  return formatEndpoint(settings.listenHost, settings.listenPort);
}

export function spoofSummary(settings: ConnectionSettings): string {
  const parts: string[] = [];
  const host = settings.spoofHost.trim();
  const uuid = settings.spoofUuid.trim();
  if (host) parts.push(`IP ${host}`);
  if (uuid) parts.push(`UUID ${shortUuid(uuid)}`);
  return parts.length > 0 ? parts.join(" · ") : "Not spoofing";
}

export function forgeFmlSummary(settings: ConnectionSettings): string {
  return describeForgeFmlSuffix(settings.forgeFml) || "Not set";
}
